import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.bashasoftware.iptv',
  appName: 'Basha IPTV',
  webDir: 'dist',
  server: {
    androidScheme: 'http',
    cleartext: true,
    allowNavigation: ['*'],
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#07080d',
  },
  ios: {
    backgroundColor: '#07080d',
    allowsLinkPreview: false,
  },
};

export default config;
