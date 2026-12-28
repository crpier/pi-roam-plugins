import { gmail } from "./plugin.ts";
import { changeRequest } from "./review-contract.ts";
export const Consent = changeRequest(gmail, "Gmail");
