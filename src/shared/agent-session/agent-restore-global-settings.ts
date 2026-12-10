/** Fork: Orca's own resume of the agent tabs that were open (dave/native-resume). */
export type AgentRestoreGlobalSettings = {
  /** After launch or a WSL distro's return, resume every agent tab still open, in place; absent = on. */
  resumeOpenAgentTabsOnLaunch?: boolean
}
