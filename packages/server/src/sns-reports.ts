// How the Lambda passes a "Something broke?" report on: it publishes to the alerts topic, the
// one the alarms in infra/alarms.tf already email from, so a report lands in the same inbox as
// an alarm. The words of the message are in report.ts.

import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { Deps } from './handler.js';
import { reportBody, reportSubject } from './report.js';

/** The environment variable Terraform puts the topic's ARN in (infra/api.tf). */
export const TOPIC_ENV = 'ALERTS_TOPIC_ARN';

export interface SnsReportsOptions {
  client: Pick<SNSClient, 'send'>;
  /** The topic's ARN. Left out, every report fails, and the player is told it didn't send. */
  topicArn: string | undefined;
}

export function snsReports({ client, topicArn }: SnsReportsOptions): Deps['sendReport'] {
  return async (report) => {
    if (!topicArn) throw new Error(`${TOPIC_ENV} is not set`);
    await client.send(
      new PublishCommand({
        TopicArn: topicArn,
        Subject: reportSubject(report),
        Message: reportBody(report),
      }),
    );
  };
}

/**
 * A client for the topic's own region (the fourth part of an ARN), so it doesn't matter where
 * the function runs. It gives up within about 7 seconds, two tries and all: the function has 10,
 * and a report that can't be sent should say so to the player, not time the whole call out.
 */
export function snsClientFor(topicArn: string | undefined): SNSClient {
  const region = topicArn?.split(':')[3];
  return new SNSClient({
    ...(region ? { region } : {}),
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 1000, requestTimeout: 2500 },
  });
}
