# The production root under mocked providers (CI only: `terraform test`).
# Identical to the other env's test apart from values.

mock_provider "aws" {
  override_during = plan

  # The network module slices the zone list; an empty mock would fail plan.
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["me-central-1a", "me-central-1b", "me-central-1c"]
    }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "111111111111"
    }
  }

  mock_data "aws_region" {
    defaults = {
      region = "me-central-1"
    }
  }

  # Mocked policy documents must still be valid JSON: the provider validates
  # assume_role_policy and bucket policies even under a mock.
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  mock_data "aws_iam_role" {
    defaults = {
      name = "schoolhub-gha-deploy-production"
    }
  }
}

mock_provider "aws" {
  alias           = "us_east_1"
  override_during = plan
}

mock_provider "random" {}

# The origin header secret, known at plan so the listener assertions can compare it.
override_resource {
  target          = module.cdn.random_password.origin_verify
  override_during = plan
  values = {
    result = "origin-secret-test"
  }
}

# modules/cdn keys its Route 53 records on the certificate's validation options,
# so they must be known at plan; a mock would leave them unknown.
override_resource {
  target          = module.cdn.aws_acm_certificate.this
  override_during = plan
  values = {
    arn = "arn:aws:acm:us-east-1:111111111111:certificate/cdn"
    domain_validation_options = [
      { domain_name = "schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
      { domain_name = "*.schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
      { domain_name = "school-a.example.net", resource_record_name = "_t0.school-a.example.net.", resource_record_type = "CNAME", resource_record_value = "_w.acm-validations.aws." },
      { domain_name = "school-b.example.net", resource_record_name = "_t1.school-b.example.net.", resource_record_type = "CNAME", resource_record_value = "_w.acm-validations.aws." },
    ]
  }
}

# Computed values that feed a for_each or an assertion, known at plan.
override_resource {
  target          = module.storage.aws_iam_policy.app_access
  override_during = plan
  values = {
    arn = "arn:aws:iam::111111111111:policy/schoolhub-production-app-access"
  }
}

override_resource {
  target          = module.cache.aws_elasticache_replication_group.this
  override_during = plan
  values = {
    primary_endpoint_address = "master.schoolhub-production.cache.amazonaws.com"
    port                     = 6379
  }
}

override_resource {
  target          = module.storage.aws_s3_bucket.uploads
  override_during = plan
  values = {
    id = "schoolhub-production-uploads"
  }
}

override_resource {
  target          = module.cache.aws_secretsmanager_secret.auth_token
  override_during = plan
  values = {
    arn = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/redis/auth-token-AbCdEf"
  }
}

variables {
  aws_region                       = "me-central-1"
  platform_domain                  = "schoolhub.example.org"
  num_proxies                      = 2
  website_cname_target             = "sites.schoolhub.example.org"
  hosted_zone_id                   = "Z0000000000000000000"
  ecr_registry                     = "111111111111.dkr.ecr.me-central-1.amazonaws.com"
  image_tag                        = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  django_secret_key_arn            = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/django/secret-key-AbCdEf"
  integrations_encryption_keys_arn = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/integrations/encryption-keys-AbCdEf"
  website_machine_tokens_arn       = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/website/machine-tokens-AbCdEf"
  dashboard_client_ip_secrets_arn  = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/dashboard/client-ip-secrets-AbCdEf"
  website_machine_token_arn        = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/website/machine-token-AbCdEf"
  website_revalidate_secret_arn    = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/website/revalidate-secret-AbCdEf"
  turnstile_secret_key_arn         = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/turnstile/secret-key-AbCdEf"
  turnstile_site_key               = "0x4-test-key"
  email_host                       = "smtp.mail-provider.example"
  default_from_email               = "no-reply@schoolhub.example"
  email_host_user_arn              = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/email/smtp-user-AbCdEf"
  email_host_password_arn          = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/email/smtp-password-AbCdEf"
  app_database_url_arn             = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/db/app-url-AbCdEf"
  migrator_database_url_arn        = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/db/migrator-url-AbCdEf"
  db_role_password_arns = {
    app      = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/db/app-password-AbCdEf"
    migrator = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/db/migrator-password-AbCdEf"
    readonly = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/db/readonly-password-AbCdEf"
  }
  sentry_dsn_arn        = "arn:aws:secretsmanager:me-central-1:111111111111:secret:schoolhub-production/sentry/dsn-AbCdEf"
  alarm_sns_topic_arns  = ["arn:aws:sns:me-central-1:111111111111:alerts"]
  custom_domain_aliases = ["school-a.example.net", "school-b.example.net"]
}

run "alb_uses_regional_certificate" {
  command = plan

  override_resource {
    target          = aws_acm_certificate.alb
    override_during = plan
    values = {
      arn = "arn:aws:acm:me-central-1:111111111111:certificate/alb"
    }
  }

  assert {
    condition     = aws_lb_listener.https.certificate_arn == aws_acm_certificate_validation.alb.certificate_arn
    error_message = "The ALB listener must use the regional certificate."
  }

  assert {
    condition     = aws_lb_listener.https.certificate_arn == "arn:aws:acm:me-central-1:111111111111:certificate/alb" && aws_lb_listener.https.certificate_arn != module.cdn.certificate_arn
    error_message = "The ALB listener must not use CloudFront's us-east-1 certificate."
  }
}

run "alb_cert_covers_every_cdn_alias" {
  command = plan

  assert {
    condition     = length(setsubtract(["schoolhub.example.org", "*.schoolhub.example.org", "school-a.example.net", "school-b.example.net"], concat([aws_acm_certificate.alb.domain_name], tolist(aws_acm_certificate.alb.subject_alternative_names)))) == 0
    error_message = "The ALB certificate must carry every name CloudFront serves, or that host gets a 502."
  }
}

run "alb_validation_reuses_cdn_records" {
  command = plan

  override_resource {
    target          = aws_acm_certificate.alb
    override_during = plan
    values = {
      arn = "arn:aws:acm:me-central-1:111111111111:certificate/alb"
      domain_validation_options = [
        { domain_name = "schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
        { domain_name = "*.schoolhub.example.org", resource_record_name = "_a.schoolhub.example.org.", resource_record_type = "CNAME", resource_record_value = "_v.acm-validations.aws." },
        { domain_name = "school-a.example.net", resource_record_name = "_b.school-a.example.net.", resource_record_type = "CNAME", resource_record_value = "_w.acm-validations.aws." },
        { domain_name = "school-b.example.net", resource_record_name = "_c.school-b.example.net.", resource_record_type = "CNAME", resource_record_value = "_x.acm-validations.aws." },
      ]
    }
  }

  assert {
    condition     = toset(aws_acm_certificate_validation.alb.validation_record_fqdns) == toset(["_a.schoolhub.example.org", "_b.school-a.example.net", "_c.school-b.example.net"])
    error_message = "The ALB validation must list every record name on its certificate (platform zone and tenant domains)."
  }
}

run "redis_token_never_in_environment" {
  command = plan

  assert {
    condition     = !contains(keys(local.api_environment), "REDIS_AUTH_TOKEN")
    error_message = "REDIS_AUTH_TOKEN must be a secret, never a plain environment variable."
  }

  assert {
    condition     = alltrue([for v in values(local.api_environment) : !strcontains(v, "rediss://")])
    error_message = "No environment variable may carry a Redis URL (it would hold the token)."
  }

  assert {
    condition     = local.api_secrets["REDIS_AUTH_TOKEN"] == module.cache.auth_token_secret_arn
    error_message = "REDIS_AUTH_TOKEN must be injected from the cache module's secret."
  }
}

run "cors_and_csrf_name_the_app_origin" {
  command = plan

  assert {
    condition     = local.api_environment["CORS_ALLOWED_ORIGINS"] == "https://app.schoolhub.example.org"
    error_message = "CORS must allow the dashboard origin."
  }

  assert {
    condition     = contains(split(",", local.api_environment["CSRF_TRUSTED_ORIGINS"]), "https://app.schoolhub.example.org")
    error_message = "CSRF must trust the dashboard origin."
  }
}

run "connections_alarm_threshold_set" {
  command = plan

  assert {
    condition     = module.database.connections_alarm_threshold == 720
    error_message = "The DatabaseConnections alarm must sit at about 80% of max_connections."
  }
}

run "dashboard_reads_runtime_env" {
  command = plan

  assert {
    condition     = local.dashboard_environment["API_BASE_URL"] == "https://api.schoolhub.example.org/api/v1" && local.dashboard_environment["PLATFORM_DOMAIN"] == "schoolhub.example.org"
    error_message = "The dashboard must get API_BASE_URL and PLATFORM_DOMAIN as server env."
  }

  assert {
    condition     = local.dashboard_environment["NUM_PROXIES"] == local.api_environment["NUM_PROXIES"]
    error_message = "The dashboard must count the same proxies as the API, or it signs the wrong client IP."
  }

  assert {
    condition     = alltrue([for name in keys(local.dashboard_environment) : !startswith(name, "NEXT_PUBLIC_")])
    error_message = "No NEXT_PUBLIC_ name: Next inlines those at build, which breaks image promotion."
  }

  assert {
    condition     = local.dashboard_secrets["DASHBOARD_CLIENT_IP_SECRETS"] == var.dashboard_client_ip_secrets_arn && local.api_secrets["DASHBOARD_CLIENT_IP_SECRETS"] == var.dashboard_client_ip_secrets_arn
    error_message = "The API and the dashboard must read the same client-IP key list, by ARN."
  }
}

run "alb_forwards_only_through_our_cloudfront" {
  command = plan

  assert {
    condition     = one(aws_lb_listener.https.default_action).type == "fixed-response" && one(one(aws_lb_listener.https.default_action).fixed_response).status_code == "403"
    error_message = "The listener's default action must be a fixed 403: nothing without the origin header reaches a target."
  }

  assert {
    condition = alltrue([
      for r in concat(module.api.listener_rules, module.dashboard.listener_rules, module.website.listener_rules) :
      r.origin_header_names == [module.cdn.origin_verify_header_name]
    ])
    error_message = "Every forward rule must require the CDN's origin header."
  }

  assert {
    condition = alltrue([
      for r in concat(module.api.listener_rules, module.dashboard.listener_rules, module.website.listener_rules) :
      toset(r.origin_header_values) == toset(module.cdn.origin_verify_header_values)
    ])
    error_message = "Every forward rule must accept every value the CDN may send."
  }

  assert {
    condition     = length(module.website.listener_rules) > 0 && toset(flatten([for r in module.website.listener_rules : r.hosts])) == toset(concat(["*.${var.platform_domain}", var.platform_domain], var.custom_domain_aliases))
    error_message = "The website rules must still route every tenant host and custom domain."
  }

  assert {
    condition     = alltrue([for r in concat(module.api.listener_rules, module.dashboard.listener_rules, module.website.listener_rules) : length(r.hosts) <= 3])
    error_message = "An ALB host condition takes at most three values."
  }
}

run "api_gets_the_mail_relay" {
  command = plan

  assert {
    condition     = local.api_environment["EMAIL_HOST"] == var.email_host && local.api_environment["DEFAULT_FROM_EMAIL"] == var.default_from_email
    error_message = "The API must get EMAIL_HOST and DEFAULT_FROM_EMAIL, or prod.py refuses to boot."
  }

  assert {
    condition     = local.api_secrets["EMAIL_HOST_USER"] == var.email_host_user_arn && local.api_secrets["EMAIL_HOST_PASSWORD"] == var.email_host_password_arn
    error_message = "The API must read the SMTP credentials as secrets, by ARN."
  }
}

run "empty_email_host_is_refused" {
  command = plan

  variables {
    email_host = ""
  }

  expect_failures = [var.email_host]
}

run "empty_turnstile_site_key_is_refused" {
  command = plan

  variables {
    turnstile_site_key = ""
  }

  expect_failures = [var.turnstile_site_key]
}
