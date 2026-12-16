// @ts-check
import { App } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import {
  ALARM_LOG_PATTERNS,
  looksLikeEmail,
  PlatformStack,
  SecretsStack,
} from '../../infra/lib/index.js';
import { AGENT_RUN_JOB_TYPE } from '../../src/jobs/agent-run-job.js';

/**
 * Build a dev platform stack, optionally with an alarm email.
 * @param {string} [alarmEmail] Who the alarms email.
 * @returns {PlatformStack} The stack.
 */
function stack(alarmEmail) {
  const app = new App();
  const secrets = new SecretsStack(app, 'Secrets', { platformEnv: 'platform-dev' });
  return new PlatformStack(app, 'Platform', {
    platformEnv: 'platform-dev',
    imageTag: 'abc1234',
    anthropicApiKeySecret: secrets.anthropicApiKey,
    teamsWebhookUrlSecret: secrets.teamsWebhookUrl,
    alarmEmail,
  });
}

/** Synthetic address for tests. */
const EMAIL = 'owner@example.com';

describe('platform alarms', () => {
  it('creates the four alarms, each sent to the alarm topic', () => {
    const template = Template.fromStack(stack(EMAIL));
    const alarms = template.findResources('AWS::CloudWatch::Alarm');

    expect(Object.values(alarms).map((alarm) => alarm.Properties.AlarmName)).toEqual([
      'ai-sdlc-platform-platform-dev-server-errors',
      'ai-sdlc-platform-platform-dev-unhealthy-targets',
      'ai-sdlc-platform-platform-dev-agent-runs-failing',
      'ai-sdlc-platform-platform-dev-notifications-failing',
    ]);
    const topic = Object.keys(template.findResources('AWS::SNS::Topic'))[0];
    for (const alarm of Object.values(alarms)) {
      expect(alarm.Properties).toMatchObject({
        AlarmActions: [{ Ref: topic }],
        Threshold: 1,
        ComparisonOperator: 'GreaterThanOrEqualToThreshold',
        TreatMissingData: 'notBreaching',
      });
    }
  });

  it('emails the address from the context', () => {
    expect(() =>
      Template.fromStack(stack(EMAIL)).hasResourceProperties('AWS::SNS::Subscription', {
        Protocol: 'email',
        Endpoint: EMAIL,
      }),
    ).not.toThrow();
  });

  it('warns, and emails nobody, without an address', () => {
    const platform = stack();

    expect(() =>
      Template.fromStack(platform).resourceCountIs('AWS::SNS::Subscription', 0),
    ).not.toThrow();
    expect(
      Annotations.fromStack(platform).findWarning('*', Match.stringLikeRegexp('nobody is emailed')),
    ).toHaveLength(1);
  });

  it('refuses something that is not an email address', () => {
    expect(() => stack('owner at example')).toThrow(/alarmEmail must be an email address/);
  });

  it('encrypts the topic with its own rotating key, which CloudWatch in this account may use', () => {
    const template = Template.fromStack(stack(EMAIL));
    const key = Object.keys(template.findResources('AWS::KMS::Key'))[0];

    expect(() =>
      template.hasResourceProperties('AWS::SNS::Topic', {
        KmsMasterKeyId: { 'Fn::GetAtt': [key, 'Arn'] },
      }),
    ).not.toThrow();
    expect(() =>
      template.hasResource('AWS::KMS::Key', {
        DeletionPolicy: 'Delete',
        Properties: Match.objectLike({
          EnableKeyRotation: true,
          PendingWindowInDays: 7,
          KeyPolicy: Match.objectLike({
            Statement: Match.arrayWith([
              Match.objectLike({
                Principal: { Service: 'cloudwatch.amazonaws.com' },
                Action: ['kms:Decrypt', 'kms:GenerateDataKey*'],
                Condition: { StringEquals: { 'aws:SourceAccount': { Ref: 'AWS::AccountId' } } },
              }),
            ]),
          }),
        }),
      }),
    ).not.toThrow();
  });

  it('refuses publishing to the topic without TLS', () => {
    expect(() =>
      Template.fromStack(stack(EMAIL)).hasResourceProperties('AWS::SNS::TopicPolicy', {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Effect: 'Deny',
              Condition: { Bool: { 'aws:SecureTransport': 'false' } },
            }),
          ]),
        }),
      }),
    ).not.toThrow();
  });

  it.each([
    ['owner@example.com', true],
    ['first.last@mail.example.co.za', true],
    ['owner@example', false],
    ['owner@.com', false],
    ['owner@example.', false],
    ['@example.com', false],
    ['owner@@example.com', false],
    ['owner @example.com', false],
    ['owner', false],
  ])('treats %s as an email address: %s', (value, expected) => {
    expect(looksLikeEmail(value)).toBe(expected);
  });

  it('waits two periods before calling targets unhealthy, so a deploy does not set it off', () => {
    expect(() =>
      Template.fromStack(stack(EMAIL)).hasResourceProperties('AWS::CloudWatch::Alarm', {
        MetricName: 'UnHealthyHostCount',
        EvaluationPeriods: 2,
        Statistic: 'Maximum',
      }),
    ).not.toThrow();
  });

  it('adds the load balancer’s and the service’s 5xx together', () => {
    const alarm = Object.values(
      Template.fromStack(stack(EMAIL)).findResources('AWS::CloudWatch::Alarm', {
        Properties: { AlarmName: 'ai-sdlc-platform-platform-dev-server-errors' },
      }),
    )[0];
    const names = alarm.Properties.Metrics.flatMap(
      (/** @type {{ MetricStat?: { Metric: { MetricName: string } } }} */ each) =>
        each.MetricStat === undefined ? [] : [each.MetricStat.Metric.MetricName],
    );

    expect(names.sort()).toEqual(['HTTPCode_ELB_5XX_Count', 'HTTPCode_Target_5XX_Count']);
  });

  it('counts the log lines the worker writes when a job fails', () => {
    // src/jobs/worker.js logs "job failed" with the job's type; the notify job's onFailed logs
    // "notification failed for good".
    expect(AGENT_RUN_JOB_TYPE).toBe('agent-run');
    expect(ALARM_LOG_PATTERNS.agentRunFailed.logPatternString).toBe(
      '{ ($.msg = "job failed") && ($.type = "agent-run") }',
    );
    expect(ALARM_LOG_PATTERNS.notificationFailed.logPatternString).toBe(
      '{ $.msg = "notification failed for good" }',
    );
    expect(() =>
      Template.fromStack(stack(EMAIL)).hasResourceProperties('AWS::Logs::MetricFilter', {
        FilterPattern: ALARM_LOG_PATTERNS.agentRunFailed.logPatternString,
        MetricTransformations: [
          Match.objectLike({
            MetricNamespace: 'ai-sdlc-platform/platform-dev',
            MetricName: 'AgentRunFailures',
            MetricValue: '1',
          }),
        ],
      }),
    ).not.toThrow();
  });
});
