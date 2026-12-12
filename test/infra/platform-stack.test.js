// @ts-check
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { platformStacks, TEST_DOMAIN } from './stacks.js';

/**
 * Synthesize a platform stack.
 * @param {'platform-dev' | 'platform-prod'} platformEnv Platform environment name.
 * @param {string} [imageTag] Image tag to deploy.
 * @returns {Template} Synthesized template.
 */
function synth(platformEnv, imageTag = 'abc1234') {
  return Template.fromStack(platformStacks(platformEnv, imageTag).platform);
}

describe('PlatformStack', () => {
  it('rolls back failed deployments with the circuit breaker', () => {
    expect(() =>
      synth('platform-dev').hasResourceProperties('AWS::ECS::Service', {
        DeploymentConfiguration: Match.objectLike({
          DeploymentCircuitBreaker: { Enable: true, Rollback: true },
          MinimumHealthyPercent: 100,
        }),
      }),
    ).not.toThrow();
  });

  it('health-checks the ALB target group on /health', () => {
    expect(() =>
      synth('platform-dev').hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
        HealthCheckPath: '/health',
      }),
    ).not.toThrow();
  });

  it('spreads the VPC over two availability zones', () => {
    const template = synth('platform-dev');

    // 2 public + 2 private (service) + 2 isolated (database) subnets.
    expect(() => template.resourceCountIs('AWS::EC2::Subnet', 6)).not.toThrow();
  });

  it('runs the requested image tag and passes it as APP_VERSION with the environment name', () => {
    const template = synth('platform-prod', 'deadbeef');

    const [task] = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
    const environment = task.Properties.ContainerDefinitions[0].Environment;
    expect(environment).toEqual(
      expect.arrayContaining([
        { Name: 'APP_VERSION', Value: 'deadbeef' },
        { Name: 'PLATFORM_ENV', Value: 'platform-prod' },
        { Name: 'PORT', Value: '8080' },
        { Name: 'BRIEF_MODEL', Value: 'claude-sonnet-5-5' },
      ]),
    );
    expect(JSON.stringify(template.toJSON())).toContain(':deadbeef');
  });

  it.each([
    ['platform-dev', 'synthetic', 'true'],
    ['platform-prod', 'live', 'false'],
  ])('sets %s to %s data with ALLOW_EXTERNAL_MODEL=%s', (platformEnv, dataClass, allow) => {
    const template = synth(/** @type {'platform-dev' | 'platform-prod'} */ (platformEnv));

    const [task] = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
    const environment = task.Properties.ContainerDefinitions[0].Environment;
    expect(environment).toContainEqual({ Name: 'DATA_CLASS', Value: dataClass });
    expect(environment).toContainEqual({ Name: 'ALLOW_EXTERNAL_MODEL', Value: allow });
  });

  it('injects the Anthropic key from the secrets stack, and keeps no key secret of its own', () => {
    const template = synth('platform-dev');

    expect(() => template.resourceCountIs('AWS::SecretsManager::Secret', 1)).not.toThrow();
    const [task] = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
    /** @type {Array<{ Name: string, ValueFrom: unknown }>} */
    const secrets = task.Properties.ContainerDefinitions[0].Secrets;
    const key = secrets.find((secret) => secret.Name === 'ANTHROPIC_API_KEY');
    expect(JSON.stringify(key?.ValueFrom)).toContain('Fn::ImportValue');
    expect(JSON.stringify(key?.ValueFrom)).toContain('AnthropicApiKey');
    const environment = task.Properties.ContainerDefinitions[0].Environment;
    expect(JSON.stringify(environment)).not.toContain('ANTHROPIC_API_KEY');
  });

  it('sends notifications to Teams, with the URL injected from the secrets stack', () => {
    const template = synth('platform-dev');

    const [task] = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
    const [container] = task.Properties.ContainerDefinitions;
    expect(container.Environment).toContainEqual({ Name: 'NOTIFIER', Value: 'teams' });
    /** @type {Array<{ Name: string, ValueFrom: unknown }>} */
    const secrets = container.Secrets;
    const url = secrets.find((secret) => secret.Name === 'TEAMS_WEBHOOK_URL');
    expect(JSON.stringify(url?.ValueFrom)).toContain('TeamsWebhookUrl');
    expect(JSON.stringify(container.Environment)).not.toContain('TEAMS_WEBHOOK_URL');
  });

  it('lets only the execution role read the key, at start-up', () => {
    const template = synth('platform-dev');

    const policies = Object.values(template.findResources('AWS::IAM::Policy'));
    const readers = policies.filter((policy) =>
      JSON.stringify(policy.Properties.PolicyDocument).includes('AnthropicApiKey'),
    );
    expect(readers).toHaveLength(1);
    expect(JSON.stringify(readers[0].Properties.Roles)).toContain('ExecutionRole');
  });

  it('uses one NAT gateway and no Container Insights in dev', () => {
    const template = synth('platform-dev');

    expect(() => template.resourceCountIs('AWS::EC2::NatGateway', 1)).not.toThrow();
    expect(() =>
      template.hasResourceProperties('AWS::ECS::Cluster', {
        ClusterSettings: [{ Name: 'containerInsights', Value: 'disabled' }],
      }),
    ).not.toThrow();
  });

  it('uses two NAT gateways and Container Insights in prod', () => {
    const template = synth('platform-prod');

    expect(() => template.resourceCountIs('AWS::EC2::NatGateway', 2)).not.toThrow();
    expect(() =>
      template.hasResourceProperties('AWS::ECS::Cluster', {
        ClusterSettings: [{ Name: 'containerInsights', Value: 'enabled' }],
      }),
    ).not.toThrow();
  });

  it('outputs the plain HTTP load balancer URL when no domain is configured', () => {
    const output = synth('platform-dev').findOutputs('ServiceUrl').ServiceUrl;

    expect(JSON.stringify(output.Value)).toContain('http://');
  });

  it('warns when synthesised without a domain', () => {
    const { platform } = platformStacks('platform-dev');

    expect(JSON.stringify(platform.node.metadata)).toContain('serves plain HTTP');
  });
});

describe('PlatformStack with a domain', () => {
  const template = Template.fromStack(
    platformStacks('platform-dev', 'abc1234', TEST_DOMAIN).platform,
  );

  it('requests a DNS-validated certificate for the dev host in the hosted zone', () => {
    expect(() =>
      template.hasResourceProperties('AWS::CertificateManager::Certificate', {
        DomainName: 'dev.example.com',
        ValidationMethod: 'DNS',
        DomainValidationOptions: [
          { DomainName: 'dev.example.com', HostedZoneId: 'Z0123456789ABCDEFGHIJ' },
        ],
      }),
    ).not.toThrow();
  });

  it('listens for HTTPS on 443 with a TLS 1.2+ policy', () => {
    expect(() =>
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
        Port: 443,
        Protocol: 'HTTPS',
        SslPolicy: 'ELBSecurityPolicy-TLS13-1-2-Res-2021-06',
      }),
    ).not.toThrow();
  });

  it('only redirects plain HTTP on port 80 to HTTPS', () => {
    expect(() =>
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
        Port: 80,
        Protocol: 'HTTP',
        DefaultActions: [
          {
            Type: 'redirect',
            RedirectConfig: { Port: '443', Protocol: 'HTTPS', StatusCode: 'HTTP_301' },
          },
        ],
      }),
    ).not.toThrow();
  });

  it('points an alias record for the dev host at the load balancer', () => {
    expect(() =>
      template.hasResourceProperties('AWS::Route53::RecordSet', {
        Name: 'dev.example.com.',
        Type: 'A',
        HostedZoneId: 'Z0123456789ABCDEFGHIJ',
        AliasTarget: Match.objectLike({ DNSName: Match.anyValue() }),
      }),
    ).not.toThrow();
  });

  it('outputs the HTTPS service URL', () => {
    expect(() =>
      template.hasOutput('ServiceUrl', { Value: 'https://dev.example.com' }),
    ).not.toThrow();
  });
});
