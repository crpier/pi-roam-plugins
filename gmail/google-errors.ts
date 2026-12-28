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
// Some gateways wrap Google RPC errors in JSON-RPC data. Match only fixed
// categories, never surface the matching text or an arbitrary upstream code.
const patterns: [RegExp, string][] = [
  [
    /has not been used in project|api (?:has been |is )?disabled|service is disabled/i,
    "API_ENABLEMENT",
  ],
  [
    /insufficient authentication scopes|insufficient oauth scopes/i,
    "SCOPE_REQUIREMENT",
  ],
  [/terms of service|terms of use|accept.{0,30}terms/i, "TERMS_REQUIREMENT"],
  [
    /administrator|admin policy|organization policy|domain policy/i,
    "ADMIN_POLICY",
  ],
  [
    /not (?:available|supported) (?:in|for) (?:this|your) (?:region|country)/i,
    "REGION_RESTRICTION",
  ],
  [
    /not (?:available|supported) for (?:this|your|consumer|personal)|not eligible|workspace (?:account|subscription) (?:is )?required/i,
    "ACCOUNT_ELIGIBILITY",
  ],
  [
    /not (?:allowlisted|whitelisted)|allowlist|early access program/i,
    "LIMITED_ACCESS",
  ],
  [
    /permission denied|does not have permission|permission_denied/i,
    "PERMISSION_DENIED",
  ],
];
function classify(error: any) {
  const layers = [error?.data?.error, error?.data, error];
  const details = layers.flatMap((e) =>
    Array.isArray(e) ? e : Array.isArray(e?.details) ? e.details : [e],
  );
  const info = details.find(
    (d) =>
      d?.["@type"] === "type.googleapis.com/google.rpc.ErrorInfo" &&
      hints.has(d.reason),
  );
  const reason = [
    info?.reason,
    ...layers.flatMap((e) => [e?.reason, e?.errors?.[0]?.reason, e?.status, e]),
  ].find((r) => hints.has(r));
  const service = info?.metadata?.service;
  const messages = layers
    .map((e) => (typeof e === "string" ? e : e?.message))
    .filter((m) => typeof m === "string")
    .join(" ")
    .slice(0, 16384);
  const category =
    !reason || reason === "PERMISSION_DENIED"
      ? patterns.find(([re]) => re.test(messages))?.[1]
      : undefined;
  return {
    reason,
    hint: hints.get(reason),
    service: services.has(service) ? service : undefined,
    category: category === reason ? undefined : category,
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
    diagnostic?.category && `Possible cause: ${diagnostic.category}`,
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
      const data = body.split(/\r?\n/).find((line) => line.startsWith("data:"));
      const envelope = JSON.parse(data ? data.slice(5) : body);
      error = envelope?.error ?? envelope;
    } catch {
      error = { message: body }; // Only fixed classifications, including plain-text failures.
    }
    return new GoogleFailure(status, stage, error);
  });
}
