
## Mobile app
- The phone app lives in `expo/`; every send to the Apple TV goes through `expo/lib/remote.ts` (`remoteLink`), so the real link replaces one module and screens never talk to the TV directly.
