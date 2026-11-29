output "service_name" {
  description = "Full ECS service name, or null for a task-only module (create_service = false)."
  value       = try(aws_ecs_service.this[0].name, null)
}

output "service_arn" {
  description = "ARN of the ECS service, or null for a task-only module."
  value       = try(aws_ecs_service.this[0].id, null)
}

output "task_definition_arn" {
  description = "ARN of the task definition Terraform created. CI registers new revisions from this family; the running revision is deliberately not managed here."
  value       = aws_ecs_task_definition.this.arn
}

output "task_definition_family" {
  description = "Task definition family. `aws ecs describe-task-definition --task-definition <family>` resolves the current revision."
  value       = aws_ecs_task_definition.this.family
}

output "task_role_arn" {
  description = "Task role. Attach further least-privilege policies to this, never to the execution role."
  value       = aws_iam_role.task.arn
}

output "task_role_name" {
  description = "Task role name, for aws_iam_role_policy_attachment in the calling environment."
  value       = aws_iam_role.task.name
}

output "execution_role_arn" {
  description = "Execution role used by the ECS agent to pull images and read injected secrets."
  value       = aws_iam_role.execution.arn
}

output "target_group_arn" {
  description = "ALB target group ARN, or null for services that take no inbound traffic."
  value       = try(aws_lb_target_group.this[0].arn, null)
}

output "log_group_name" {
  description = "CloudWatch log group. The incident runbook starts here."
  value       = aws_cloudwatch_log_group.this.name
}

output "desired_count" {
  description = "Effective baseline task count after the celery-beat singleton guard."
  value       = local.effective_desired_count
}

output "listener_rules" {
  description = "Each forward rule's priority, hosts and required origin header, so the env roots can test the routing. Sensitive: it carries the header values."
  value = [for r in aws_lb_listener_rule.this : {
    priority             = r.priority
    hosts                = flatten([for c in r.condition : [for h in c.host_header : tolist(h.values)]])
    origin_header_names  = flatten([for c in r.condition : [for h in c.http_header : h.http_header_name]])
    origin_header_values = flatten([for c in r.condition : [for h in c.http_header : tolist(h.values)]])
  }]
  sensitive = true
}
