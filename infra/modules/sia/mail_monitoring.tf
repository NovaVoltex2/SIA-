# SES sending identity, and CloudWatch alarms.

# ── SES ────────────────────────────────────────────────────────────────────────
# The app sends over SES's SMTP endpoint (SMTP_URL secret). SMTP credentials are derived from
# an IAM user's access key; create them by hand in the SES console so the key never lands in
# Terraform state, then store smtps://USER:PASS@email-smtp.<region>.amazonaws.com:465 in the
# sia/<env>/SMTP_URL secret.
resource "aws_sesv2_email_identity" "domain" {
  count          = var.mail_domain == null ? 0 : 1
  email_identity = var.mail_domain
}

# ── Alarms ─────────────────────────────────────────────────────────────────────
resource "aws_sns_topic" "alarms" {
  name              = "sia-${var.env}-alarms"
  kms_master_key_id = "alias/aws/sns"
}

resource "aws_sns_topic_subscription" "alarm_email" {
  count     = var.alarm_email == null ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# Any message in a DLQ means deliveries failed 5 times: someone should look.
resource "aws_cloudwatch_metric_alarm" "dlq_not_empty" {
  for_each            = aws_sqs_queue.dlq
  alarm_name          = "${each.value.name}-not-empty"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = each.value.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

# Work piling up: the worker is down or too slow.
resource "aws_cloudwatch_metric_alarm" "queue_backlog_age" {
  for_each            = aws_sqs_queue.main
  alarm_name          = "${each.value.name}-backlog-age"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateAgeOfOldestMessage"
  dimensions          = { QueueName = each.value.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 2
  threshold           = 900
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "sia-${var.env}-api-5xx"
  namespace           = "AWS/AppRunner"
  metric_name         = "5xxStatusResponses"
  dimensions          = { ServiceName = aws_apprunner_service.service["api"].service_name, ServiceID = aws_apprunner_service.service["api"].service_id }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 10
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}
