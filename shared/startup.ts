export const startupDefaults = {
  login: false, postgres: false, website: false, inventory: false,
  tunnel: true, tray: false, recover: false
};
export type StartupOptions = typeof startupDefaults;
export type StartupView = {
  options: StartupOptions;
  loginSupported: boolean;
  message: string;
};

export function parseStartup(input: unknown): StartupOptions {
  const options = { ...startupDefaults };
  for (const key of Object.keys(options) as (keyof StartupOptions)[]) {
    const value = (input as Partial<StartupOptions> | null)?.[key];
    if (typeof value !== 'boolean') throw new Error('Invalid startup settings.');
    options[key] = value;
  }
  return options;
}

// A tunnel owns its authenticated website process. Never launch a second local
// website, or enable a previously disabled tunnel, as a side effect of startup.
export function startupPlan(options: StartupOptions, remoteEnabled: boolean) {
  return {
    postgres: options.postgres,
    website: remoteEnabled && options.tunnel ? 'tunnel' : options.website ? 'local' : 'off',
    inventory: options.inventory
  } as const;
}
