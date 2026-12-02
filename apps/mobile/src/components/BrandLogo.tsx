import Svg, { Path, Rect, Circle, Defs, LinearGradient, Stop } from 'react-native-svg';

export type BrandId = 'whatsapp' | 'instagram' | 'telegram' | 'x' | 'facebook' | 'sms' | 'email';

/**
 * The real marks for the apps in the share sheet, drawn as inline SVG so they render the same on Android,
 * iOS and web with no image files. `mono` is the colour used for the X mark (black in light, white in dark).
 */
export function BrandLogo({ id, size = 28, mono = '#000' }: { id: BrandId; size?: number; mono?: string }) {
  switch (id) {
    case 'whatsapp':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path
            fill="#25D366"
            d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.14-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35zM12.05 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.89-9.89 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 7c0 5.45-4.44 9.88-9.88 9.88zM20.52 3.45A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89 0-3.18-1.24-6.17-3.48-8.41z"
          />
        </Svg>
      );
    case 'instagram':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Defs>
            <LinearGradient id="igGrad" x1="0" y1="1" x2="1" y2="0">
              <Stop offset="0" stopColor="#FEDA77" />
              <Stop offset="0.35" stopColor="#F58529" />
              <Stop offset="0.6" stopColor="#DD2A7B" />
              <Stop offset="0.85" stopColor="#8134AF" />
              <Stop offset="1" stopColor="#515BD4" />
            </LinearGradient>
          </Defs>
          <Rect x="2" y="2" width="20" height="20" rx="6" fill="none" stroke="url(#igGrad)" strokeWidth="2" />
          <Circle cx="12" cy="12" r="4.6" fill="none" stroke="url(#igGrad)" strokeWidth="2" />
          <Circle cx="17.4" cy="6.6" r="1.3" fill="#DD2A7B" />
        </Svg>
      );
    case 'telegram':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Circle cx="12" cy="12" r="12" fill="#27A7E7" />
          <Path
            fill="#fff"
            d="M5.43 11.87c3.5-1.52 5.83-2.53 7-3.01 3.33-1.39 4.02-1.63 4.47-1.64.1 0 .32.02.46.14.12.1.16.23.17.33.02.1.04.31.02.48-.18 1.9-.96 6.5-1.36 8.62-.17.9-.5 1.2-.82 1.23-.7.06-1.23-.46-1.9-.9-1.06-.69-1.66-1.12-2.68-1.8-1.19-.78-.42-1.21.26-1.9.18-.18 3.25-2.98 3.31-3.23.01-.03.01-.15-.06-.21-.07-.06-.17-.04-.25-.02-.11.02-1.8 1.14-5.08 3.35-.48.33-.91.49-1.3.48-.43-.01-1.25-.24-1.86-.44-.75-.24-1.34-.37-1.29-.78.03-.21.32-.43.89-.66z"
          />
        </Svg>
      );
    case 'x':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path
            fill={mono}
            d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
          />
        </Svg>
      );
    case 'facebook':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Circle cx="12" cy="12" r="12" fill="#1877F2" />
          <Path
            fill="#fff"
            d="M16.67 15.47 17.2 12h-3.33V9.75c0-.95.47-1.88 1.96-1.88h1.51V4.92s-1.37-.23-2.68-.23c-2.74 0-4.53 1.66-4.53 4.67V12H7.08v3.47h3.05V24h3.74v-8.53z"
          />
        </Svg>
      );
    case 'sms':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Circle cx="12" cy="12" r="12" fill="#34C759" />
          <Path fill="#fff" d="M12 5.5c-3.6 0-6.5 2.4-6.5 5.3 0 1.6.9 3.1 2.3 4.1-.1.9-.5 1.7-1.1 2.3 1.4-.1 2.6-.6 3.5-1.3.5.1 1.1.2 1.8.2 3.6 0 6.5-2.4 6.5-5.3S15.6 5.5 12 5.5z" />
        </Svg>
      );
    case 'email':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Circle cx="12" cy="12" r="12" fill="#5B6B7B" />
          <Rect x="5.5" y="7.5" width="13" height="9" rx="1.6" fill="none" stroke="#fff" strokeWidth="1.6" />
          <Path d="M6 8.5l6 4.6 6-4.6" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
  }
}
