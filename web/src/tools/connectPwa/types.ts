export type PhoneTlsState = {
  tlsReady: boolean;
  tlsError: string;
  tlsFixHint: string;
  transport: string;
  allowInsecureHttp: boolean;
  phoneUseHttps: boolean;
  httpFallback: boolean;
  mode: 'tailscale' | 'local' | 'pending' | 'unavailable';
  caFingerprint: string;
  caTrustHttpUrl: string;
  caTrustQr: string;
  usingTailscaleCert: boolean;
  tlsHostname: string;
  tailscaleCertHostname: string;
  leafSans: string[];
  leafExpiresAt: string;
  tailscaleCertExpiresAt: string;
  sanCoversHostname: boolean;
  requiresCaTrust: boolean;
  installHttpsUrl: string;
  certStatusDetail: string;
  validUntil: string;
};

export type ConnectPwaDevice = { id: string; userAgent: string; ip: string; lastSeen: string };

export type ConnectPwaState = {
  desktopAvailable?: boolean;
  running: boolean;
  port: number;
  error: string;
  addresses: string[];
  useTailscale: boolean;
  tailscale: { available: boolean; address?: string; hostname?: string; error?: string };
  phoneTls: PhoneTlsState | null;
  qrUrl: string;
  qr: string;
  devices: ConnectPwaDevice[];
  reachability: { freight: boolean; palletvision: boolean };
  manualAddress?: string;
};

export type ConnectPwaAction = 'status' | 'setTailscale' | 'setManualAddress' | 'setPhoneUseHttps' | 'setAllowInsecureHttp' | 'retryPhoneCertificate';
export type ConnectPwaActionData = { enabled?: boolean; address?: string; usePhoneHttps?: boolean };
