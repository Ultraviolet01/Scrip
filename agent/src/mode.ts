/** What the agent may do on its own: nothing, look without sending, or pay. Off unless someone says otherwise. */
export type Mode = "off" | "preview" | "live";

export function agentMode(value: string | undefined): Mode {
  const mode = value || "off";
  if (mode !== "off" && mode !== "preview" && mode !== "live") throw new Error("SCRIP_AGENT is off, preview (sends nothing) or live");
  return mode;
}
