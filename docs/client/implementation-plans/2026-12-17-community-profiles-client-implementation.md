# Community page editing and member profiles: NetZero client implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Heads and admins edit a community's Glocal page (text, images, timeline, videos, links) and its members (profile-only members, leader, CU details, photos, account linking) from NetZero's community management page.

**Architecture:** The communities API module gains the routes of design 7.2–7.3, and one upload helper serves products and communities. A new profile panel with a hook beside the existing members and admin panels; the members panel moves to member ids. No server knowledge lives in components: hooks own requests and state.

**Tech Stack:** React 18 with Create React App (`react-scripts`), axios through `api/client.js`, Jest and React Testing Library, SCSS modules.

**Spec:** [Design](../../server/implementation-plans/2026-12-17-community-profiles-and-glocal-netzero-only-design.md) sections 7.2, 7.3 and 8. Server contract: [server plan](../../server/implementation-plans/2026-12-17-community-profiles-server-implementation.md) Tasks 6–8.

## Global Constraints

- general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c`: read its React client guidelines (`references/CLIENT-REACT-GUIDELINES.md`) and NetZero's [architecture guide](../../GENERAL_ARCHITECTURE.md) client sections before Task 1.
- Every API method resolves to the response's `data` and rejects with `ApiError` (existing `request()` pattern in `api/communities.js`).
- Member routes use `memberId`, never `userId`.
- Rights shown in the UI follow design U6: heads of the selected community and admins edit the page; only admins see Glocal publishing, featured and order. The server stays the authority; refusals show the server's message.
- Upload messages: `400` "This file is not a supported image (JPEG, PNG, GIF or WebP).", `409` server message, `413` "This file is too large.", `429` "Too many uploads. Try again in a minute.", `503` "Image uploads are paused. Try again later."
- A stale save (`409` with a version conflict) shows "Someone else changed this page. Reload to see the latest." and reloads the profile without losing the form's unsaved text until the user confirms.
- Thai first: labels and placeholders follow the existing page's language (Thai with English field captions where the page already does so).
- CI: `npm test --prefix netzero-client -- --watchAll=false --runInBand` and the production build in `scripts/jenkins-ci.sh` must pass.

## Review Focus

- A head switches the selected community while a save or upload is in flight: the late result must not land in the newly selected community (hook test `ignores results for a community that is no longer selected`).
- A member photo preview is a blob URL from the signed-in route: it must be revoked on change and unmount, and a `404` shows the empty avatar, not a broken image (hook test `revokes photo previews`).
- Reordering with a stale list (someone added an item meanwhile): the server's `409` reloads the list and shows the message (hook test `reloads after an order conflict`).
- An admin opens an archived community: editing controls are visible but the server refuses heads; the admin can still save (panel test `archived community shows an archived notice`).
- Ten gallery files where one is too large: the whole upload is refused, the message names the limit, and the gallery is unchanged (hook test `a refused batch leaves the gallery unchanged`).

---

### Task 1: API layer and shared upload helper

**Files:**
- Create: `netzero-client/src/api/imageUpload.js`, `netzero-client/src/api/imageUpload.test.js`
- Modify: `netzero-client/src/api/communities.js`, `netzero-client/src/api/communities.test.js`, `netzero-client/src/api/products.js` (its three upload methods call the helper; names and return shapes unchanged)
- Modify (keep the suite and build green): the existing callers of `updateMember`/`removeMember` (`components/community/CommunityMembersPanel/useCommunityMembers.js` and its test) pass the member's `memberId`; Task 2 does the full members UI. Ruling (pre-flight).

**Interfaces:**
- Produces:
  - `uploadImages({ path, field, files, method = 'post' }): Promise<object>` and `uploadImageMessage(error: ApiError): string` (the Global Constraints messages).
  - `communitiesService` adds: `getProfile(communityId)`, `updateProfile(communityId, { version, ...fields })`, `updateGlocalSettings(communityId, { glocalStatus, isFeatured, glocalOrder })`, `createTimelineItem(communityId, item)`, `updateTimelineItem(communityId, itemId, updates)`, `deleteTimelineItem(communityId, itemId)`, `reorderTimeline(communityId, ids)`, the same four for `Video` and `Link`, `uploadCover(communityId, file)`, `uploadGalleryImages(communityId, files)`, `reorderGallery(communityId, imageIds)`, `updateImageAlt(communityId, imageId, alt)`, `deleteGalleryImage(communityId, imageId)`, `uploadTimelineImage(communityId, itemId, file)`, `removeTimelineImage(communityId, itemId)`, `uploadVideoThumbnail(communityId, videoId, file)`, `removeVideoThumbnail(communityId, videoId)`, `linkMemberAccount(communityId, memberId, email)`, `unlinkMemberAccount(communityId, memberId)`, `uploadMemberPhoto(communityId, memberId, file)`, `removeMemberPhoto(communityId, memberId)`, `fetchMemberPhoto(communityId, memberId): Promise<Blob>`; `addMember(communityId, { email, role } | { profile })`; `updateMember` and `removeMember` take `memberId`.
- [ ] **Step 1: Write failing tests:** in `communities.test.js`, a table of every method → HTTP verb, URL and body (for example `reorderGallery(3, [9, 8])` → `PUT /api/v1/communities/3/images/gallery/order` with `{ imageIds: [9, 8] }`; `addMember(3, { profile: {...} })` posts no `email`); in `imageUpload.test.js`, `sends multipart with the field name`, `maps 413 to the size message`, `maps 503 to the paused message`.
- [ ] **Step 2: Run** `npm test --prefix netzero-client -- --watchAll=false src/api`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the API tests and the existing product tests. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 2: Members panel on member ids with profile-only members

**Files:**
- Modify: `netzero-client/src/components/community/CommunityMembersPanel/{CommunityMembersPanel.jsx,MemberEditor.jsx,useCommunityMembers.js,useCommunityMembers.test.js,CommunityMembersPanel.module.scss}`
- Modify: `netzero-client/src/utils/communityForms.js` and its test — remove `photoUrl` (the server rejects it now; photos are uploaded) and add the new member fields.
- Create: `netzero-client/src/components/community/CommunityMembersPanel/MemberPhoto.jsx`, `useMemberPhoto.js`, `useMemberPhoto.test.js`

**Interfaces:**
- Consumes: Task 1 member methods. Member shape from the server plan Task 6 (`memberId`, `hasAccount`, `isLeader`, `occupation`, `cuAlumni`, `cuDetails`, `photo`).
- Produces: `useCommunityMembers(communityId)` returns `{ members, status, error, addAccountMember, addProfileMember, saveMember, removeMember, linkAccount, unlinkAccount, uploadPhoto, removePhoto, reload }`; `useMemberPhoto({ communityId, memberId, version })` returns `{ src, status }`.
- UI: the add form offers "Existing account (email)" or "Profile only"; each row shows an account badge or "No account"; the editor adds the leader switch, occupation, CU alumni, research projects and collaborations (add/remove rows of `{ th, en }`), photo upload and remove, and link/unlink account. Showing on Glocal still asks "The member agreed to be shown" (existing).
- [ ] **Step 1: Write failing tests:** `adds a profile-only member`; `links an account by email and shows the server message on 409`; `unlink by the member hides them` (state reflects the returned row); `ignores results for a community that is no longer selected`; `revokes photo previews` (URL.revokeObjectURL called on version change and unmount; a `404` gives `src` null).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the client suite. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: Community page panel

**Files:**
- Create: `netzero-client/src/components/community/CommunityProfilePanel/{CommunityProfilePanel.jsx,CommunityProfilePanel.module.scss,useCommunityProfile.js,useCommunityProfile.test.js,ProfileForm.jsx,ImageManager.jsx,OrderedListEditor.jsx,GlocalSettings.jsx}`
- Modify: `netzero-client/src/pages/CommunityManagement/CommunityManagement.jsx` (a "Community page" tab beside Members for heads and admins), `useCommunityManagement.js` if the selection state needs it

**Interfaces:**
- Consumes: Task 1 profile, timeline, video, link and image methods; `uploadImageMessage`.
- Produces: `useCommunityProfile(communityId)` returns `{ data, status, error, notice, saveProfile, saveGlocalSettings, timeline: listActions, videos: listActions, links: listActions, images: { uploadCover, uploadGallery, reorder, updateAlt, remove, uploadTimelineImage, removeTimelineImage, uploadVideoThumbnail, removeVideoThumbnail }, reload }`, where `listActions` is `{ create, update, remove, reorder }`. `OrderedListEditor` takes `{ items, renderItem, onMove(fromIndex, toIndex), onRemove }` and is used for timeline, videos, links and the gallery.
- UI: sub-tabs Profile (tagline, story, story details, schedule, established year, registration open), Images (cover, gallery with alt text, move up/down, remove), Timeline (period, title, description, image), Videos (YouTube link, title, thumbnail), Links (kind, value, labels, public switch). Admins also see Glocal: status (draft/published), featured, order; publishing errors show the server's message.
- [ ] **Step 1: Write failing tests:** `loads the editor data`; `saves with the current version`; `shows the conflict message and reloads after 409`; `reloads after an order conflict`; `a refused batch leaves the gallery unchanged`; `hides Glocal settings from heads`; `archived community shows an archived notice`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the client suite and `CI=false npm run build --prefix netzero-client` with the CI script's variables. Expected: PASS, no new warnings in the new files.
- [ ] **Step 5: Commit.**

### Task 4: Records

- [ ] Add this plan to `docs/client/implementation-plans/CURRENT.md`; after the development check (server plan R2), record the result in `docs/client/architecture-logs/code-changes/2026-12-17-community-profiles-client.md` linked to the canonical server record.
