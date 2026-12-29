export type SetupState = {
  folder: string;
  wsl: boolean;
  engine: boolean;
  runtime: boolean;
  managed: boolean;
  database: boolean;
  website: boolean;
  inventory: boolean;
  customDatabase: boolean;
};

export function nextSetupStep(s: SetupState) {
  if (s.customDatabase) return 'external';
  if (!s.wsl) return 'wsl';
  if (!s.engine) return 'engine';
  if (!s.runtime) return 'runtime';
  if (!s.managed || !s.database || !s.website || !s.inventory) return 'start';
  return 'ready';
}
