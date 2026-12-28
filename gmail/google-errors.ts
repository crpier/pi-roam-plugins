// Generated from provider-sdk/google-errors.ts by scripts/provider-sdk.mjs. Edit the source.
import { bounded, Failure } from "./http.ts";

// Only exact protocol constants can leave this file. Never copy a provider's
// messages, headers, descriptions, URLs, request IDs, or project identifiers.
const hints = new Map([
  [
    "SERVICE_DISABLED",
    "Check API enablement in the OAuth client’s Google Cloud project.",
  ],
  [
    "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
    "Check the scopes granted to this connection.",
  ],
  ["ACCESS_TOKEN_EXPIRED", "The access token expired."],
  ["IAM_PERMISSION_DENIED", "Check Google IAM permissions."],
  ["ORG_RESTRICTION_VIOLATION", "Check organization restrictions."],
  ["SECURITY_POLICY_VIOLATED", "Check the organization’s security policy."],
  ["CONSUMER_INVALID", "Check the Google Cloud project."],
  ["BILLING_DISABLED", "Check the project’s billing status."],
  ["RATE_LIMIT_EXCEEDED", "Check the API quota."],
  [
    "PERMISSION_DENIED",
    "Google denied access without a more specific recognized reason.",
  ],
  ["UNAUTHENTICATED", "Google could not authenticate this request."],
  ["RESOURCE_EXHAUSTED", "Check Google service limits."],
  ["invalid_grant", "The grant is invalid or expired. Start a new connection."],
  ["invalid_client", "Check the Desktop OAuth client configuration."],
  ["unauthorized_client", "This OAuth client is not authorized."],
  ["access_denied", "Google refused this authorization."],
  ["invalid_scope", "Check the requested Google scopes."],
  ["admin_policy_enforced", "Check Google Workspace administrator policy."],
  [
    "accessNotConfigured",
    "Check API enablement in the OAuth client’s Google Cloud project.",
  ],
  ["insufficientPermissions", "Check the granted permissions."],
  ["domainPolicy", "Check Google Workspace administrator policy."],
]);
const services = new Set([
  "gmailmcp.googleapis.com",
  "calendarmcp.googleapis.com",
  "gmail.googleapis.com",
  "calendar.googleapis.com",
]);
function classify(error: any) {
  const details = Array.isArray(error?.details) ? error.details : [];
  const info = details.find(
    (d: any) =>
      d?.["@type"] === "type.googleapis.com/google.rpc.ErrorInfo" &&
      hints.has(d.reason),
  );
  const reason = [
    info?.reason,
    error?.errors?.[0]?.reason,
    error?.status,
    error,
  ].find((r) => hints.has(r));
  const service = info?.metadata?.service;
  return {
    reason,
    hint: hints.get(reason),
    service: services.has(service) ? service : undefined,
  };
}
export class GoogleFailure extends Failure {
  readonly diagnostic;
  constructor(status: string, stage: string, error?: unknown) {
    super(status);
    this.diagnostic = { stage, ...classify(error) };
  }
}
export function describe(
  status: string,
  diagnostic?: GoogleFailure["diagnostic"],
) {
  return [
    diagnostic?.stage,
    status,
    diagnostic?.reason,
    diagnostic?.service,
    diagnostic?.hint,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function googleRequest(
  stage: string,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
) {
  return bounded(url, init, signal, 12000, (status, body) => {
    let error: unknown;
    try {
      error = JSON.parse(body)?.error;
    } catch {
      /* Non-JSON, oversized or interrupted error. */
    }
    return new GoogleFailure(status, stage, error);
  });
}
