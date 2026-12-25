/* Included-agent choice validation. Pro/Lifetime includes exactly 1
   agent: any of the 12 original agents, any flagship template agent, or
   one generated workflow agent by its exact name. Arbitrary text is
   refused so the included-agent entitlement cannot be faked. */
import { generatedAt } from "./ownGenerated.js";
import { AGENTS, LIBRARY } from "./ownLibrary.js";

const FIXED_NAMES = new Set<string>([
  ...AGENTS.map((a) => a.name),
  ...LIBRARY.map((t) => t.agent.name),
]);

export function isAllowedAgentChoice(name: string): boolean {
  const value = name.trim();
  if (!value || value.length > 160) return false;
  if (FIXED_NAMES.has(value)) return true;
  // Generated workflow agent: "<Business> <Problem> Agent <index+1>".
  const match = / Agent (\d{1,5})$/.exec(value);
  if (!match) return false;
  const index = Number(match[1]) - 1;
  if (index < 0 || index >= 30000) return false;
  return generatedAt(index).agent.name === value;
}

export const AGENT_CHOICE_NAMES: string[] = AGENTS.map((a) => a.name);
