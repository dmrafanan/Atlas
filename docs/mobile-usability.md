# Phone usability

The shared phone stylesheet is `apps/web/app/mobile.css`; layouts above the phone breakpoints retain their desktop presentation.

- Staff navigation expands through the native Menu disclosure on widths up to 850px, including role-appropriate staff destinations and sign out.
- On widths up to 700px the inbox shows either the queue or the selected conversation. All conversations returns to the queue; selecting a conversation moves focus and scrolls to the thread.
- Touch controls have a 44px minimum height in the main workflows. Form fields use 16px text to avoid iOS focus zoom.
- Store navigation flows below the header, so the demo banner cannot displace an absolutely positioned menu.
- Shopping chat follows `visualViewport` height and offset when available, with dynamic viewport and safe-area fallbacks. Pinch zoom remains enabled.
- Tables keep horizontal scrolling inside their own containers; employee forms and request summaries fit one column.

Verification on 2026-11-16: TypeScript check and production build passed; web tests passed 64 with 2 existing live API tests skipped. Chrome's 390 x 844 responsive preview verified the store menu, staff demo sign-in, staff menu, selecting a conversation, and returning to the queue. Saved Sites version 5 contains the verified build; public deployment awaits approval. Physical iOS/Android keyboards and Safari safe-area behavior still need a real-device check.
