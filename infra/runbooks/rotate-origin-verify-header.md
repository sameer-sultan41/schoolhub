# Runbook — Rotate the CloudFront origin header secret

**Purpose.** Replace the secret `X-Origin-Verify` value that CloudFront sends to the ALB, on a
schedule or because it may have leaked, without a single request getting a 403.

**How it works.** The ALB's security group admits CloudFront's origin-facing prefix list,
which covers every CloudFront distribution, not only ours. So the HTTPS listener's default
action is a fixed 403, and every forward rule also requires `X-Origin-Verify` to match a
secret that only our distribution sends (AWS: "Restrict access to Application Load
Balancers"). Without it, anyone could point their own distribution at the ALB's DNS name
and skip our WAF on login, password reset and the contact form.

The secret is a `random_password` in `modules/cdn`, one per *generation*. Two variables in
each environment root drive it:

| Variable | Default | Meaning |
| --- | --- | --- |
| `origin_verify_versions` | `["1"]` | Generations the ALB accepts. Two only mid-rotation. |
| `origin_verify_active_version` | `"1"` | The generation CloudFront sends. Must be in the list. |

Generation names are arbitrary strings; use the next integer. The value lives in Terraform
state (as the Redis AUTH token does) and is marked sensitive, so plans print
`(sensitive value)` and CI prints counts only.

**Why three applies, not one.** The CloudFront change and the listener-rule change do not
depend on each other, so one apply may update them in either order. If CloudFront switches
first, every request 403s until the rules catch up. Each step below is its own apply.

**Spec.** [`security.md`](../../docs/06-security/security.md) SEC-16 and
[`hosting-deployment.md`](../../docs/02-architecture/hosting-deployment.md) §4.

## Preconditions

- [ ] You can run `terraform plan` and `terraform apply` for the environment.
- [ ] Nobody else is applying to this environment at the same time.
- [ ] If the value leaked: the incident is open ([`incident.md`](incident.md)).

## Steps

Shown for generation `1` to `2`. Set the variables in the environment's tfvars.

1. **Accept both.** `origin_verify_versions = ["1", "2"]`, `origin_verify_active_version = "1"`.
   Plan: one `random_password` to create, and every `aws_lb_listener_rule` to update in place.
   Nothing on the CloudFront distribution. Apply.
2. **Switch CloudFront.** `origin_verify_active_version = "2"`. Plan: the distribution only.
   Apply. Terraform waits until the distribution reports `Deployed`, which means every edge
   sends the new value.
3. **Verify** the platform answers through CloudFront (deploy runbook, Verification), and the
   ALB's `HTTPCode_ELB_4XX_Count` metric has not risen.
4. **Drop the old one.** `origin_verify_versions = ["2"]`. Plan: every listener rule updated,
   `random_password.origin_verify["1"]` destroyed. Apply.

Never remove the active generation from the list; the cdn module's validation refuses it.

## Verification

- Requests through CloudFront still succeed on every host: `api.`, `app.` and a tenant site.
- The ALB's `HTTPCode_ELB_4XX_Count` stays flat. A rise during step 2 or 4 means a request
  reached a rule without a value it accepts: re-apply the previous step's variables.
- A direct request to the ALB's DNS name times out: the security group drops anything that
  is not a CloudFront address. The 403 is what a CloudFront distribution other than ours gets.

## Rollback

Before step 4, put `origin_verify_active_version` back to the old generation and apply; the
ALB still accepts it. After step 4 the old value is gone: start a new rotation instead.
