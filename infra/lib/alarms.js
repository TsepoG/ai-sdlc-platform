// @ts-check
import { Annotations, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  Alarm,
  ComparisonOperator,
  MathExpression,
  TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { HttpCodeElb, HttpCodeTarget } from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { PolicyStatement, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Key } from 'aws-cdk-lib/aws-kms';
import { FilterPattern, MetricFilter } from 'aws-cdk-lib/aws-logs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { APP_NAME } from './constants.js';

/** Every alarm looks at five-minute periods. */
const PERIOD = Duration.minutes(5);
/** Unhealthy targets must last this many periods: a deploy replaces the task briefly. */
const UNHEALTHY_PERIODS = 2;
/** Days a deleted alarm key waits before it is gone (the shortest KMS allows). */
const KEY_PENDING_DAYS = 7;
/** Every alarm fires on one occurrence; no data (a quiet period) is fine. */
const ON_ANY = Object.freeze({
  threshold: 1,
  comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
  treatMissingData: TreatMissingData.NOT_BREACHING,
});

/**
 * Log lines the alarms count. The server logs JSON (pino): `msg` is the message, and the job
 * worker adds the job's `type` (src/jobs/worker.js, src/notifications/job.js).
 */
export const ALARM_LOG_PATTERNS = Object.freeze({
  agentRunFailed: FilterPattern.all(
    FilterPattern.stringValue('$.msg', '=', 'job failed'),
    FilterPattern.stringValue('$.type', '=', 'agent-run'),
  ),
  notificationFailed: FilterPattern.stringValue('$.msg', '=', 'notification failed for good'),
});

/**
 * Whether a value looks like an email address: one `@`, something before it, a dot after it and
 * no spaces. SNS sends a confirmation to it, so this only catches typos.
 * @param {string} value Value from the CDK context.
 * @returns {boolean} Whether it looks like an email address.
 */
export function looksLikeEmail(value) {
  const parts = value.split('@');
  if (parts.length !== 2 || /\s/.test(value)) {
    return false;
  }
  const [local, domain] = /** @type {[string, string]} */ (parts);
  const dot = domain.indexOf('.');
  return local !== '' && dot > 0 && dot < domain.length - 1;
}

/**
 * The alarm topic, encrypted with its own key. CloudWatch can't publish to a topic encrypted
 * with the AWS managed SNS key, so this key lets CloudWatch in this account use it. The key is
 * removed with the stack: it protects alarm messages in flight, nothing stored.
 * @param {import('constructs').Construct} scope Stack to create it in.
 * @param {string} platformEnv Platform environment name.
 * @returns {Topic} The topic.
 */
function alarmTopic(scope, platformEnv) {
  const key = new Key(scope, 'AlarmTopicKey', {
    description: `Encrypts ${APP_NAME} ${platformEnv} alarm notifications`,
    enableKeyRotation: true,
    removalPolicy: RemovalPolicy.DESTROY,
    pendingWindow: Duration.days(KEY_PENDING_DAYS),
  });
  key.addToResourcePolicy(
    new PolicyStatement({
      principals: [new ServicePrincipal('cloudwatch.amazonaws.com')],
      actions: ['kms:Decrypt', 'kms:GenerateDataKey*'],
      resources: ['*'],
      conditions: { StringEquals: { 'aws:SourceAccount': Stack.of(scope).account } },
    }),
  );
  return new Topic(scope, 'AlarmTopic', {
    displayName: `${APP_NAME} ${platformEnv}`,
    masterKey: key,
    enforceSSL: true,
  });
}

/**
 * @typedef {object} AlarmProps
 * @property {string} platformEnv Platform environment name, for metric and alarm names.
 * @property {import('aws-cdk-lib/aws-logs').ILogGroup} logGroup The service's log group.
 * @property {import('aws-cdk-lib/aws-elasticloadbalancingv2').ApplicationLoadBalancer} loadBalancer
 *   The service's load balancer.
 * @property {import('aws-cdk-lib/aws-elasticloadbalancingv2').ApplicationTargetGroup} targetGroup
 *   The service's target group.
 * @property {string} [email] Who is emailed when an alarm fires (CDK context `alarmEmail`); without
 *   it the alarms still exist, and nobody is told.
 */

/**
 * Alarms for the platform, sent to an SNS topic that emails the owner: server errors at the load
 * balancer, unhealthy targets, agent runs failing, and Teams notifications failing for good. Each
 * alarm is a standard-resolution alarm; with the topic's key they cost a dollar or two a month.
 * @param {import('constructs').Construct} scope Stack to create them in.
 * @param {AlarmProps} props Settings.
 * @returns {{ topic: Topic, alarms: Alarm[] }} The topic and the alarms.
 * @throws {Error} When `email` is given and isn't an email address.
 */
export function createAlarms(scope, { platformEnv, logGroup, loadBalancer, targetGroup, email }) {
  const topic = alarmTopic(scope, platformEnv);
  if (email === undefined) {
    Annotations.of(scope).addWarning(
      'No alarmEmail in the CDK context: the alarms fire, but nobody is emailed.',
    );
  } else if (looksLikeEmail(email)) {
    topic.addSubscription(new EmailSubscription(email));
  } else {
    throw new Error('alarmEmail must be an email address');
  }

  /**
   * Count matching log lines as a metric.
   * @param {string} id Construct ID and metric name.
   * @param {import('aws-cdk-lib/aws-logs').IFilterPattern} filterPattern Lines to count.
   * @returns {import('aws-cdk-lib/aws-cloudwatch').Metric} The metric, summed per period.
   */
  const countLines = (id, filterPattern) =>
    new MetricFilter(scope, `${id}Filter`, {
      logGroup,
      filterPattern,
      metricNamespace: `${APP_NAME}/${platformEnv}`,
      metricName: id,
      metricValue: '1',
    }).metric({ statistic: 'Sum', period: PERIOD });

  const alarms = [
    new Alarm(scope, 'ServerErrorsAlarm', {
      alarmName: `${APP_NAME}-${platformEnv}-server-errors`,
      alarmDescription: 'The load balancer or the service answered with a 5xx.',
      metric: new MathExpression({
        expression: 'FILL(elb, 0) + FILL(target, 0)',
        usingMetrics: {
          elb: loadBalancer.metrics.httpCodeElb(HttpCodeElb.ELB_5XX_COUNT, { period: PERIOD }),
          target: loadBalancer.metrics.httpCodeTarget(HttpCodeTarget.TARGET_5XX_COUNT, {
            period: PERIOD,
          }),
        },
        period: PERIOD,
        label: '5xx responses',
      }),
      ...ON_ANY,
      evaluationPeriods: 1,
    }),
    new Alarm(scope, 'UnhealthyTargetsAlarm', {
      alarmName: `${APP_NAME}-${platformEnv}-unhealthy-targets`,
      alarmDescription: 'A service task has failed its health check for ten minutes.',
      metric: targetGroup.metrics.unhealthyHostCount({ statistic: 'Maximum', period: PERIOD }),
      ...ON_ANY,
      evaluationPeriods: UNHEALTHY_PERIODS,
    }),
    new Alarm(scope, 'AgentRunsFailingAlarm', {
      alarmName: `${APP_NAME}-${platformEnv}-agent-runs-failing`,
      alarmDescription: 'An agent run failed; drafting pauses once its retries run out.',
      metric: countLines('AgentRunFailures', ALARM_LOG_PATTERNS.agentRunFailed),
      ...ON_ANY,
      evaluationPeriods: 1,
    }),
    new Alarm(scope, 'NotificationsFailingAlarm', {
      alarmName: `${APP_NAME}-${platformEnv}-notifications-failing`,
      alarmDescription: 'A Teams notification failed for good after its retries.',
      metric: countLines('NotificationFailures', ALARM_LOG_PATTERNS.notificationFailed),
      ...ON_ANY,
      evaluationPeriods: 1,
    }),
  ];
  const action = new SnsAction(topic);
  for (const alarm of alarms) {
    alarm.addAlarmAction(action);
  }
  return { topic, alarms };
}
