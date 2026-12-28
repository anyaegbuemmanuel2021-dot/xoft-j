export const NAV = ['overview', 'chat', 'voice', 'memory', 'projects', 'agents', 'tasks', 'browser', 'computer', 'coding', 'files', 'knowledge', 'automations', 'integrations', 'activity', 'security', 'settings'];
export const WIDGETS = ['status', 'provider', 'voice', 'memory', 'activeTasks', 'completedTasks', 'agents', 'conversations', 'activity', 'health', 'system'];
const w = (...ids) => ids.map((x) => (Array.isArray(x) ? { id: x[0], size: x[1] } : { id: x, size: 1 }));
export const PRESETS = {
  Default: { widgets: w(['status', 2], 'provider', 'voice', 'memory', 'activeTasks', 'completedTasks', ['conversations', 2], 'agents', ['activity', 2], 'health', 'system') },
  Compact: { widgets: w('status', 'provider', 'activeTasks', 'memory', 'health', 'system') },
  Productivity: { widgets: w(['activeTasks', 2], 'completedTasks', ['conversations', 2], 'memory', ['activity', 3], 'agents') },
  Developer: { widgets: w('provider', 'health', 'system', ['agents', 2], 'activeTasks', ['activity', 3]) },
  'Voice-first': { widgets: w(['voice', 3], 'status', 'provider', ['conversations', 2], 'memory') }
};
export const DEFAULT_UI = () => ({
  theme: 'dark', accent: '#4cc9f0', density: 'comfortable', startPage: 'overview', activeLayout: 'Default', layouts: {},
  sidebar: { collapsed: false, order: [...NAV], hidden: [] },
  voice: { wakeWord: 'xoft', wakeAliases: [], wake: false, followUpSeconds: 20, language: 'en', speed: 1, interrupt: true },
  automation: { confirmWrites: true, confirmExternal: false },
  limits: { maxSteps: 6 }, agentSettings: {}, memory: {}, computer: { apps: [], control: { enabled: false } }, notify: { integrationId: '', onJobDone: false, onApproval: false }
});
