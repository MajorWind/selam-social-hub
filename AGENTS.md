
## Mobile app
- The phone app lives in `expo/`; every send to the Apple TV goes through `expo/lib/remote.ts` (`remoteLink`), so the real link replaces one module and screens never talk to the TV directly.
- The Apple TV protocol (Companion: pairing, encryption, keys, text) is plain TypeScript in `expo/lib/atv/` with no phone APIs, so `bun test` and a fake television can run it; native parts (sockets, discovery, secure storage) are loaded only in `expo/lib/net.ts`, each behind a presence check.
- Pure rules the tests cover live in files that import no `react-native` (`expo/lib/remote-keys.ts`); `expo/lib/remote.ts` re-exports them.
- The phone's TCP sockets are the app's own Expo module in `expo/modules/atv-socket/` (Kotlin, Android only), not an npm package: bridge-style socket packages (`react-native-tcp-socket`) were absent from the installed app on this React Native.
