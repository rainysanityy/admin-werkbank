/**
 * Patch-Agent per SSH einrichten (Patch-Stand → „Per SSH einrichten“).
 * Das frisch erzeugte Agent-Token liegt nur im Speicher dieses Browser-Tabs (nicht in URL, sessionStorage oder einem Schnellbefehl),
 * höchstens 15 Minuten und nur für genau einen Server. Das Terminal tippt es erst ein, wenn der Server unsichtbar danach fragt
 * (read -s): so steht es weder im Befehl noch in der Shell-History noch in der Aufzeichnung.
 */
import { SNIPPET_BUILTINS } from '../api/sshSnippetBuiltins';
import type { SshSnippetStep } from '../api/types';

let pending: { hostId: string; token: string; until: number } | null = null;

export function setPendingAgentToken(hostId: string, token: string) { pending = { hostId, token, until: Date.now() + 15 * 60_000 }; }
/** Token für diesen Server, ohne es zu verbrauchen */
export function peekAgentToken(hostId: string | undefined): string | null {
  if (!pending || pending.until < Date.now()) { pending = null; return null; }
  return hostId && pending.hostId === hostId ? pending.token : null;
}
export function clearAgentToken() { pending = null; }

/** Text, mit dem „Patch-Agent installieren“ nach dem Token fragt (siehe sshSnippetBuiltins.ts) */
export const TOKEN_PROMPT = 'Agent-Token aus Patch-Stand (Eingabe unsichtbar):';

/** Schritte: erst dem Werkbank-Zertifikat vertrauen (CA-Kette, bzw. vorläufig selbstsigniert), dann „Patch-Agent installieren“ */
export function agentSetupSteps(trustCert: boolean, selfSigned = false): SshSnippetStep[] {
  const pick = (k: string) => SNIPPET_BUILTINS.find((b) => b.key === k)!.steps;
  return [...(trustCert ? pick(selfSigned ? 'werkbank-selfsigned' : 'werkbank-ca') : []), ...pick('agent-install')];
}
