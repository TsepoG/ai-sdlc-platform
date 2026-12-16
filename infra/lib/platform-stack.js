// @ts-check
import { Annotations, CfnOutput, Duration, Stack } from 'aws-cdk-lib';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import { Port, SubnetType, Vpc } from 'aws-cdk-lib/aws-ec2';
import { Repository } from 'aws-cdk-lib/aws-ecr';
import {
  Cluster,
  ContainerImage,
  ContainerInsights,
  LogDrivers,
  Secret as EcsSecret,
} from 'aws-cdk-lib/aws-ecs';
import { ApplicationLoadBalancedFargateService } from 'aws-cdk-lib/aws-ecs-patterns';
import { ApplicationProtocol, SslPolicy } from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { HostedZone } from 'aws-cdk-lib/aws-route53';
import { createAlarms } from './alarms.js';
import { createArtifactBucket } from './artifact-bucket.js';
import { createDatabase, POSTGRES_PORT } from './database.js';
import {
  APP_NAME,
  CONTAINER_PORT,
  ENV_SETTINGS,
  HEALTH_PATH,
  repositoryName,
} from './constants.js';

const MAX_AZS = 2;
const TASK_CPU = 256;
const TASK_MEMORY_MIB = 512;
const HEALTH_CHECK_GRACE_SECONDS = 60;
const HEALTH_CHECK_INTERVAL_SECONDS = 15;
const SUBNET_CIDR_MASK = 24;
/** Model the Brief stage routes to (config/routing.yaml); priced in config/models.yaml. */
const BRIEF_MODEL = 'claude-sonnet-5-5';
/** Prefix of every content key (src/content stores `sha256/<hash>`). */
const CONTENT_KEY_PREFIX = 'sha256/';

/**
 * @typedef {object} PlatformStackProps
 * @property {keyof typeof ENV_SETTINGS} platformEnv Platform environment name.
 * @property {string} imageTag Image tag (commit SHA) to run from the registry.
 * @property {import('aws-cdk-lib/aws-secretsmanager').ISecret} anthropicApiKeySecret The model
 *   API key, from the long-lived secrets stack.
 * @property {import('aws-cdk-lib/aws-secretsmanager').ISecret} teamsWebhookUrlSecret The Teams
 *   workflow URL notifications are posted to, from the long-lived secrets stack.
 * @property {import('./domain.js').DomainSettings} [domain] Domain to serve HTTPS on; without it
 *   the load balancer serves plain HTTP (synth only: deploys refuse to run without a domain).
 * @property {SignInSettings} [identity] Who may sign in, from the identity stack. With a domain,
 *   it turns on sign-in and the workflow API; without one, both stay off.
 * @property {string} [alarmEmail] Who the alarms email (CDK context `alarmEmail`).
 */

/**
 * @typedef {object} SignInSettings
 * @property {string} issuerUrl OpenID Connect issuer (the user pool's provider URL).
 * @property {string} clientId App client ID.
 * @property {import('aws-cdk-lib/aws-secretsmanager').ISecret} clientSecret The app client's
 *   secret, injected as OIDC_CLIENT_SECRET.
 * @property {string} signInBaseUrl Base URL of the provider's managed login domain.
 */

/** Load balancer hops in front of the service: the ALB only, so the client IP is the ALB's peer. */
const PROXY_HOPS = 1;

/**
 * Container settings for sign-in through the identity stack's user pool, with the workflow API
 * on behind it (ADR 0007). Cognito has no standard sign-out endpoint in its discovery document,
 * so its `/logout` URL is passed in full, returning people to the platform's home page.
 * @param {import('./domain.js').DomainSettings} domain Domain the service is served on.
 * @param {SignInSettings} identity Sign-in settings.
 * @returns {{ environment: Record<string, string>, secrets: Record<string, EcsSecret> }} Plain
 *   settings and secrets for the container.
 */
export function signInSettings(domain, identity) {
  const baseUrl = `https://${domain.host}`;
  const logoutUri = encodeURIComponent(`${baseUrl}/`);
  return {
    environment: {
      AUTH_MODE: 'oidc',
      WORKFLOW_API_ENABLED: 'true',
      PUBLIC_BASE_URL: baseUrl,
      OIDC_ISSUER: identity.issuerUrl,
      OIDC_CLIENT_ID: identity.clientId,
      OIDC_LOGOUT_URL: `${identity.signInBaseUrl}/logout?client_id=${identity.clientId}&logout_uri=${logoutUri}`,
      TRUST_PROXY_HOPS: String(PROXY_HOPS),
    },
    secrets: { OIDC_CLIENT_SECRET: EcsSecret.fromSecretsManager(identity.clientSecret) },
  };
}

/**
 * Load balancer settings for HTTPS on the environment's host: a DNS-validated certificate, a
 * modern TLS policy, port 80 redirecting to 443, and an alias record in the hosted zone.
 * @param {Stack} scope Stack to create the certificate in.
 * @param {import('./domain.js').DomainSettings} domain Domain settings.
 * @returns {Partial<import('aws-cdk-lib/aws-ecs-patterns').ApplicationLoadBalancedFargateServiceProps>}
 *   Props for the load-balanced service.
 */
function httpsProps(scope, domain) {
  // From attributes, not a lookup, so synth needs no AWS credentials.
  const zone = HostedZone.fromHostedZoneAttributes(scope, 'Zone', {
    hostedZoneId: domain.hostedZoneId,
    zoneName: domain.domainName,
  });
  const certificate = new Certificate(scope, 'Certificate', {
    domainName: domain.host,
    validation: CertificateValidation.fromDns(zone),
  });
  return {
    certificate,
    protocol: ApplicationProtocol.HTTPS,
    // TLS 1.3 and 1.2 with forward-secret ciphers only.
    sslPolicy: SslPolicy.TLS13_RES,
    redirectHTTP: true,
    domainName: domain.host,
    domainZone: zone,
  };
}

/**
 * VPC, ECS cluster, a Fargate service behind an ALB, its PostgreSQL database and artifact bucket,
 * for one platform environment.
 */
export class PlatformStack extends Stack {
  /**
   * Create the platform stack.
   * @param {import('constructs').Construct} scope Parent construct.
   * @param {string} id Stack ID.
   * @param {PlatformStackProps & import('aws-cdk-lib').StackProps} props Stack settings.
   */
  constructor(
    scope,
    id,
    {
      platformEnv,
      imageTag,
      anthropicApiKeySecret,
      teamsWebhookUrlSecret,
      domain,
      identity,
      alarmEmail,
      ...stackProps
    },
  ) {
    super(scope, id, stackProps);
    const settings = ENV_SETTINGS[platformEnv];
    const signIn =
      domain === undefined || identity === undefined
        ? { environment: {}, secrets: {} }
        : signInSettings(domain, identity);

    const vpc = new Vpc(this, 'Vpc', {
      maxAzs: MAX_AZS,
      natGateways: settings.natGateways,
      subnetConfiguration: [
        { name: 'Public', subnetType: SubnetType.PUBLIC, cidrMask: SUBNET_CIDR_MASK },
        { name: 'Private', subnetType: SubnetType.PRIVATE_WITH_EGRESS, cidrMask: SUBNET_CIDR_MASK },
        // No route out at all: only the service can reach the database, on 5432.
        { name: 'Database', subnetType: SubnetType.PRIVATE_ISOLATED, cidrMask: SUBNET_CIDR_MASK },
      ],
    });
    const cluster = new Cluster(this, 'Cluster', {
      vpc,
      containerInsightsV2: settings.containerInsights
        ? ContainerInsights.ENABLED
        : ContainerInsights.DISABLED,
    });
    const logGroup = new LogGroup(this, 'LogGroup', { retention: RetentionDays.ONE_MONTH });

    this.database = createDatabase(this, {
      vpc,
      platformEnv,
      protectData: settings.protectData,
    });
    this.artifactBucket = createArtifactBucket(this, { protectData: settings.protectData });
    // The generated secret is always present for Credentials.fromGeneratedSecret.
    const dbSecret = /** @type {import('aws-cdk-lib/aws-secretsmanager').ISecret} */ (
      this.database.secret
    );

    // Imported by name so this stack does not depend on RegistryStack being in the same app run.
    const repository = Repository.fromRepositoryName(
      this,
      'Repository',
      repositoryName(platformEnv),
    );

    this.service = new ApplicationLoadBalancedFargateService(this, 'Service', {
      cluster,
      cpu: TASK_CPU,
      memoryLimitMiB: TASK_MEMORY_MIB,
      desiredCount: settings.desiredCount,
      publicLoadBalancer: true,
      ...(domain === undefined ? {} : httpsProps(this, domain)),
      healthCheckGracePeriod: Duration.seconds(HEALTH_CHECK_GRACE_SECONDS),
      // Keep the old task until the new one is healthy, so a bad deploy never reduces capacity.
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { enable: true, rollback: true },
      taskImageOptions: {
        image: ContainerImage.fromEcrRepository(repository, imageTag),
        containerPort: CONTAINER_PORT,
        logDriver: LogDrivers.awsLogs({ streamPrefix: APP_NAME, logGroup }),
        environment: {
          NODE_ENV: 'production',
          PORT: String(CONTAINER_PORT),
          LOG_LEVEL: 'info',
          APP_VERSION: imageTag,
          PLATFORM_ENV: platformEnv,
          // TLS with certificate verification; the image trusts the RDS CA bundle it ships.
          DATABASE_SSL: 'true',
          CONTENT_STORE: 's3',
          CONTENT_BUCKET: this.artifactBucket.bucketName,
          DATA_CLASS: settings.dataClass,
          ALLOW_EXTERNAL_MODEL: String(settings.externalModel),
          BRIEF_MODEL,
          NOTIFIER: 'teams',
          ...signIn.environment,
        },
        // Individual fields, never the whole JSON; ECS's execution role reads them at start-up,
        // so the task role itself needs no access to the secret.
        secrets: {
          DATABASE_HOST: EcsSecret.fromSecretsManager(dbSecret, 'host'),
          DATABASE_PORT: EcsSecret.fromSecretsManager(dbSecret, 'port'),
          DATABASE_NAME: EcsSecret.fromSecretsManager(dbSecret, 'dbname'),
          DATABASE_USER: EcsSecret.fromSecretsManager(dbSecret, 'username'),
          DATABASE_PASSWORD: EcsSecret.fromSecretsManager(dbSecret, 'password'),
          // Used only where ALLOW_EXTERNAL_MODEL is true (dev); a placeholder value means the stub.
          ANTHROPIC_API_KEY: EcsSecret.fromSecretsManager(anthropicApiKeySecret),
          // Until it is set by hand the placeholder is not an https URL, so notifications go to
          // the log (one warning at start-up).
          TEAMS_WEBHOOK_URL: EcsSecret.fromSecretsManager(teamsWebhookUrlSecret),
          ...signIn.secrets,
        },
      },
    });
    this.database.connections.allowFrom(
      this.service.service,
      Port.tcp(POSTGRES_PORT),
      'Service to database',
    );
    // Content is written once and never deleted, so the task may only get and put objects under
    // the content-addressed prefix: no list, delete, tagging, retention or bucket access.
    this.service.taskDefinition.taskRole.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject'],
        resources: [this.artifactBucket.arnForObjects(`${CONTENT_KEY_PREFIX}*`)],
      }),
    );
    this.service.targetGroup.configureHealthCheck({
      path: HEALTH_PATH,
      interval: Duration.seconds(HEALTH_CHECK_INTERVAL_SECONDS),
    });

    this.alarms = createAlarms(this, {
      platformEnv,
      logGroup,
      loadBalancer: this.service.loadBalancer,
      targetGroup: this.service.targetGroup,
      email: alarmEmail,
    });

    if (domain === undefined) {
      Annotations.of(this).addWarning(
        'No domain configured: the load balancer serves plain HTTP, and sign-in and the workflow API are off.',
      );
    }
    new CfnOutput(this, 'ServiceUrl', {
      value:
        domain === undefined
          ? `http://${this.service.loadBalancer.loadBalancerDnsName}`
          : `https://${domain.host}`,
      description: 'Public URL of the service (HTTPS when a domain is configured).',
    });
  }
}
