# Raw Ai Director

A desktop app for directing AI films quickly and visually.

**Script → Direction → Story bible → Shots (3D previz) → Prompts for your video model**

You import a script, answer a visual direction interview, and get a shot list where every shot has a rendered 3D frame and a top-down camera plan. Edit the camera by dragging it in 3D or by picking from rendered options. The app then writes prompts in the exact format of the video platform you choose (Seedance first), including reference image tags and an upload list.

---

## Run it

### Windows: download and install
**[⬇ Download Raw Ai Director for Windows](https://github.com/omar966/ai-film-studio/releases/latest/download/Raw-Ai-Director-Setup.exe)**

This link always gives you the newest version. Run the installer once. After that the app **updates itself**: it checks for new versions when it starts and every few hours, downloads them in the background, and shows a *restart to update* button in the bottom bar. Your projects and settings are kept. Re-running the installer repairs or reinstalls the app; uninstall it from Windows Settings → Apps.

The installer isn't code-signed yet, so Windows SmartScreen may warn you: click **More info → Run anyway**.

### Publishing a new version
1. Change `"version"` in `package.json` (for example `0.1.1`).
2. Commit and push to `main`.
3. GitHub Actions (`.github/workflows/release.yml`) sees the new version, builds the Windows installer and publishes the release `vX.Y.Z`. Installed apps update themselves. Pushes that don't change the version don't create a release.

### From source (Windows, macOS, Linux)
Needs [Node.js 20+](https://nodejs.org).

```bash
npm install
npm start            # build and open the app
npm run dev          # development mode with hot reload
npm run dist:win     # Windows installer + portable exe in release/
npm run dist:mac     # macOS .dmg (run this on a Mac)
npm run dist:linux   # Linux AppImage
```

---

## The workflow

| Step | What you do |
|---|---|
| **1. Script** | Drop in a **PDF, Fountain, Final Draft (.fdx) or text** file, or **paste** the whole script or one scene at a time. Scenes are split by their headings. You can edit, reorder or delete scenes. |
| **2. Direction** | Pick a **look** (12 styles), frame shape, camera personality, lens feel, coverage, pacing, texture and genre. Every look card shows the same little scene so you can compare them (**two people wide**, **close on a face**, or **my first scene**), with a short line saying what the light does ("hard side light · desaturated · hazy"). The **lighting environments** are thumbnails too: a grey ball shows the light's softness and direction, a mirror ball shows the surroundings. Or click **Suggest from my script** to let your AI propose all of it. |
| **3. Story bible** | **AI breakdown** finds characters (with visual descriptions), **costumes per scene** and locations. **Quick breakdown** does the same offline from the script. The app works out **how many reference images each one needs** (lead: 4, supporting: 3, minor: 1, extra: 0, locations: 1 to 3) and shows a readiness meter. Drop images onto the slots. |
| **4. Shots** | **Direct shot by shot** walks you through the script one moment at a time (see below). **AI plan** does it for you: it reads the scene moment by moment and gives every shot its size, angle, move, lens, duration, subjects, dialogue and sound, plus **where everyone is and how they move** during the shot. **Quick shot list** works offline. Each shot card shows the rendered frame and a top-down plan, with a badge for shots that have their own setup (◆) or continue the action (↪). Change anything from the card. |
| **3D editor** | Click a frame to open it. Drag characters, props, the **start (green)** and **end (red)** camera and their look-at points. Switch to **Through the lens** and drag to frame the shot like a camera operator. Press **Play** to watch the move. Choose size, angle and lens from **rendered thumbnails of your actual scene**, and camera moves from animated diagrams. When you drag the camera, the app works out the move name (push in, orbit, crane...) so the prompt follows what you built. The prompt preview updates live. |
| **5. Storyboard** | All shots as frames (stills, takes or previz) with continuity flags. Drag to reorder, insert a shot with AI anywhere, get AI coverage suggestions, save and restore scene versions, and play the board as a slideshow with the voices. |
| **6. Edit** | Voice every line (your computer's voices, ElevenLabs, or record your own voice), fit shot lengths to the dialogue, then cut: reorder shots, trim or extend them, re-time and adjust speech, add music with fades. Export the cut as a video with sound, or the mix as WAV. |
| **7. Export** | Choose the platform, then **Shot by shot** or **Multi-shot** (several shots in one 15 s Seedance generation with timestamps). Use **Instant template** or **AI-written** prompts. Copy one or all, or **Export folder**, which writes `prompts.md / .json / .csv`, a `storyboard.html`, your reference images and a previz frame for every shot. |

Composition goes into the prompt: the app projects your 3D blocking through the lens and writes things like *"Noor frame left, foreground, facing camera; Elias frame right, background, in profile."*

## Talk to it

The fastest way to work: open a location in the **3D location editor**, or go to **Direct shot by shot**, click the **orb** at the bottom right, and just talk. It is one ongoing conversation with your own Claude: it answers out loud, remembers what you said, and builds in front of you while it speaks. Change your mind in the middle of a sentence, or talk over it; it stops, listens and goes on from there. **Type** starts the same conversation without the microphone.

- **Build a place by talking:** *"a foggy fishing village at dawn, everybody left, one lit window"*, then *"lonelier"*, *"lower sun, coming towards us"*, *"what if the church is crooked?"*. It shapes the land, builds houses, boats and props from scratch, scatters trees and stones, sets the sun, sky, mist and lamps, looks at the result with its own eyes and fixes what is wrong.
- **Direct a shot by talking:** *"she comes in slowly, stops, looks back at the door"*, *"closer, and lower, he should feel small"*, *"start on her hands, drift up to her face"*. It places and animates people pose by pose, operates the camera, lights the scene and plays the shot for you. *"Good, keep it, next moment"* adds the shot and moves on. The 3D view fills the window beside the conversation; **Show all controls** brings the full page back. People stand on what is under them (a jetty, a deck, stairs), and a lantern or candle in a hand really lights the scene.
- **Think out loud:** ask for ideas (*"give me three ways to shoot this"*). It has opinions, and it changes nothing when you are only talking.
- **Point:** switch on **Point** and draw on the 3D view while you talk: circle a thing (*"get rid of this"*), tap a spot (*"put a well here"*), draw an arrow (*"she walks like this"*). Right-drag and the wheel still move the view. You can also just move the view around while you speak: it sees where you went.
- **Notes:** switch on **Notes** to walk through the set or the shot like after a rehearsal: everything you say becomes a numbered note, with what you pointed at. Then press **Do all** or say *"go ahead"*. Each note gets a tick and a word on what was done; the round arrow next to a note sends it back when it isn't right yet.
- **Camera and Picture:** with **Camera** on, it sees your webcam while you talk: show a gesture, how someone should stand, a sketch on paper. **Picture** (or paste, or drop) shows it a reference image. Pictures go to your AI engine only together with something you say; when Camera is off, nothing is taken.
- **Undo:** say *"undo"*, or press Ctrl+Z: everything from one answer is one step.
- **Voice** (the gear): a natural voice and speech recognition that run **on your own computer**, free and private (about 180 MB, downloaded once when you first start talking), or OpenAI and ElevenLabs voices with your own key, or the computer's own voice. **How it thinks** trades speed for care.

The live conversation needs Claude Code as the AI engine. With another engine it still works, only slower: each answer arrives in one piece. Conversations and notes last until you close the app; what was built is part of the project.

## Directing shot by shot

**Shots → Direct shot by shot** (or **Direct** on one scene) goes through the script one moment at a time, each action line or line of dialogue in turn, and shows how many moments already have a shot.

- **Choose how the shot relates to the others:**
  - **Same moment, new angle:** everyone stays where they are; only the camera changes (classic coverage).
  - **Continue the action:** the shot starts exactly where the previous one ended, so the action keeps moving.
  - **New setup:** a fresh arrangement for this shot only. The other shots keep theirs.
- **Frame the camera yourself, like in Blender:** the **Live camera** view puts the shot camera in the 3D set. **Camera view** looks through the shot camera; **Free view** looks around the set without touching the shot. The **lock** button works like Blender's *lock camera to view*: locked (**Camera follows view**), dragging, scrolling and **W A S D / Q E** in the camera view move the shot camera (Shift for faster); unlocked (**Camera stays**), any move there takes you to the free view and the shot stays as it is. **Camera to view** puts the shot camera where you are looking from in the free view. **F** (or **Frame**) frames what is selected (click a person in either view), or everyone in the shot: in the free view it moves your view, in the locked camera view it aims and moves the camera. Switch between the **Start** and **End** of a camera move; in the free view you can also drag the green (start) or red (end) camera gizmo. **Camera keys:** move the **Time** bar to any moment and move the camera there: that sets a camera key (a blue mark on the Time bar and a chip under the floor plan; click it to go there, × deletes it). The camera passes through every key, from start to end. Dragging swings the camera around what it looks at; **Alt + drag** turns it where it stands instead (pan and tilt), so you can look away from the people. A camera you placed or keyed by hand stays as it is when people move, join the shot or the scene is rearranged; only picking a size, angle, move or lens, **Auto**, or **Re-frame** frames it automatically again. **Play** runs the shot, and with **Loop** on it repeats. **Full screen** fills the whole window with the live camera and its controls (Esc to leave). On the floor plan you can also drag the camera and its aim dot, with sliders for camera height and aim height. **Auto** goes back to automatic framing, and so does picking a size or angle; picking a **camera move** keeps your camera and plays the move from there. **Length** sets how long the shot lasts.
- **Work on a character right there:** click someone on the plan or in the 3D view. **Pose by hand** zooms in: drag the coloured balls on hands, feet, head and chest (elbows and knees bend by themselves), or click a **white ring** on a joint to turn just that joint with rotate rings (turn the head left and right, twist the chest, swing an arm or a leg). **Say it:** type a pose ("arms crossed, looking at the floor", or a fix like "lower the left arm") and press **Pose**, or an action ("walks to the door and turns back") and press **Animate** to get a start pose, an end pose and the walk between. Quick fixes: **Look at camera**, **Mirror**, **Face forward**. **Holds** puts a phone, cup, bottle, glass, pistol, knife, sword, flashlight, book, letter, bag, staff, umbrella or flowers in either hand, with Turn, Tilt, Roll and Size. **Animate: walk** makes them walk during the shot; **Size** scales them in this shot. Move the time slider and change **Size** again to keyframe it (they grow or shrink between the keys; yellow chips under the slider jump to each key, × deletes one). Untick **Stick to the ground** to let them fly or float: a **Height** slider appears (metres above the ground) and keyframes the same way. Click the name at the top of the card (the pencil) to rename them; the old name stays linked to the script. **+ New** in the "In the shot" row adds a new character or extra right there. **Scale tool:** in the free view (or the 3D editor), click a person or prop and press **T** (or the **Scale** button in the 3D editor), then drag the white centre of the handles to make them bigger or smaller; a person's size keys at the playhead like the slider (in the 3D editor, with **Animate** on or once their size is keyed).
- **Your own props:** under the floor plan, **Props → + Add a prop → Upload a 3D model from this computer** brings in a GLB, glTF, FBX or OBJ file and puts it next to where the camera looks. It is saved in your 3D model library (**My 3D models**) so you can use it again in any shot. Click it (in the list or in the free view) for **Size** (its largest side in metres), **Turn** and delete, and drag it in the free view to move it. Simple blocks (table, chair, car...) are in the same list. The **Holds** list for a character also takes your own 3D models (or a new upload), with Turn, Tilt, Roll and Size.
- **Direct it in one sentence:** the box under the live camera takes the whole shot in your own words, e.g. *"low angle close-up on Noor as she turns to the window, slow push in"* or *"wide shot: Elias walks up beside Noor holding a cup, the camera trucks right with him"*. Press Enter (or **Direct**): the AI sets only what you asked for (size, angle, camera move, lens, length, who the shot is about) and what each person does (a pose, or an action with a start and an end pose, walking up to someone, what they hold). Someone who is not in the shot yet is brought in. `Ctrl+Z` undoes it.
- **Perform the camera:** **Perform camera** on the live camera gives a 3-second countdown, then plays the shot in real time while you operate the camera yourself: **W A S D** move, **Q E** down and up, drag the mouse to look, the wheel zooms, **Shift** is faster. A gamepad works too (left stick move, right stick look, triggers down and up, bumpers zoom). The camera has some weight, like a dolly and a fluid head, so moves come out smooth. The move you made becomes the shot's camera, with your own timing; perform it again to replace it, **Esc** cancels.
- **Edit location** on the live camera opens the location in the 3D location editor (below), starting from this shot's camera.
- **Studio layout** (the default; the button at the top switches to the classic long page): the live camera is big and stays on screen with **Add shot** right under it, and the side panel has two tabs, **Blocking** (plan, people, poses, props) and **Shot** (size, angle, camera move, lens, length, who the shot is about), each scrolling on its own.
- **Pose keys on a timeline:** drag the **Time** bar under the live camera to any moment of the shot, then pose (chips, Pose by hand, Say it, quick fixes): the pose becomes a **key** at that moment (a yellow mark on the Time bar) and the character moves smoothly from key to key. Click a key chip to jump to it, × to remove it. At 0 s you set the starting pose.
- **Act it out:** on the directing page, click a character: it is at the bottom of their card. In the 3D editor (**Add and fine-tune in 3D**), click a character: it is at the top of their pose panel (Shot tab). There, **Webcam** gives a 3-second countdown and then records you for 3 to 20 seconds; **Use a video** takes a clip of someone acting (from a phone is fine). Body tracking runs on your computer (nothing is uploaded) and turns the movement into pose keys: arms, legs, chest and head turn, sitting or standing. Longer than the shot, it is squeezed in; shorter, it plays at real speed and holds the last pose. Stand back so the camera sees you down to the hips (whole body for the legs).
- **Reuse:** **Save pose** keeps a pose in **My poses** for anyone in any shot; **Same as last shot** copies the pose and what they hold from the end of the previous shot (continuity).
- **Paint it:** with an image engine set up (Settings → Generation), **Paint it** on the live camera renders this exact framing as a finished still in your film's look; **Back to 3D** returns to the previz. The painted frame is kept with the shot.
- **Place people on the plan** and drag the white dot to turn them. Switch the plan to **Moves** and drag someone to where they go during the shot: they walk (or run) there, and the shot shows a start and an end frame. Bring characters into the shot or take them out, and pick a pose (a chair appears when someone sits where there is none).
- **Pick the shot:** size and angle (including over the shoulder) from rendered thumbnails of this very shot, the camera move from animated diagrams, then lens and length. Two big frames show the start and the end of the shot, and you can scrub through any move.
- **Add shot, next moment** moves on; **Add, another angle** covers the same moment again; **Add and fine-tune in 3D** opens the 3D editor.
- **AI ideas for this moment** suggests three different ways to shoot it. Load one, then change anything.
- **AI: direct the rest of this scene** / **of the script** plans every moment from here on that has no shot yet. Your own shots stay.

The 3D editor has the same choice for any shot under **Shot setup**: **Same setup**, **New action** (its own copy of the blocking) or **Continue from** the previous shot. The **Cast** tab adds or removes people from the scene, or from just this shot when it has its own setup, and can create a new character or extra on the spot.

**The camera follows film grammar:** over-the-shoulder shots stay behind the near shoulder (the lens gets longer automatically when the actors are far apart), shots keep to the same side of the line as the shot before them (the 180° rule), and tracking, trucking and panning shots travel with a character who walks.

---

## AI engines (your own accounts, no API keys)

The app runs AI command-line tools already installed on your computer, so it uses your existing subscriptions. Open **Settings → AI engines** to see what's found. Use **Install** and **Log in** (these open a terminal) and **Test**, and pick the default engine in the top bar.

| Engine | Install | Log in |
|---|---|---|
| Claude Code | `npm install -g @anthropic-ai/claude-code` | `claude` |
| Codex CLI (ChatGPT) | `npm install -g @openai/codex` | `codex login` |
| Gemini CLI | `npm install -g @google/gemini-cli` | `gemini` |
| OpenCode | `npm install -g opencode-ai` | `opencode auth login` |
| Grok CLI (community) | `npm install -g @vibe-kit/grok-cli` | `grok` (needs an xAI key) |
| Qwen Code | `npm install -g @qwen-code/qwen-code` | `qwen` |
| Cursor Agent | see cursor.com/cli | `cursor-agent login` |
| Ollama (offline, free) | ollama.com/download | `ollama pull llama3.1` |

Every engine's command, arguments and model can be changed under **Configure**, and you can add any other CLI as a **Custom command**. Without any engine, the offline **Quick** buttons still give you a full workflow.

---

## Video platforms are editable "skills"

Each platform is a JSON profile that holds its limits (durations, max reference images, aspect ratios), reference-tag syntax (Seedance: `@Image1`), prompt template, multi-shot format, camera vocabulary and a prompting guide.

- **Settings → Video platforms → Create with AI**: type a model name (Kling 2.5, MiniMax Hailuo, Veo 3, Runway...) and your AI engine writes a new profile. Claude Code can research the current docs while it does this.
- **Update with AI** refreshes a profile when the model changes. **Edit** opens the JSON and the guide directly.
- Profiles are stored in your user data folder. **Open profiles folder** shows where.

> The built-in Seedance 2.0 profile (4 to 15 s clips, up to 9 reference images, `@ImageN` tags, native audio, multi-shot) reflects what was known when it was written. Run **Update with AI** once to check it against the current docs.

---

## 3D characters, sets and blocking

- **Mannequins:** every character gets a realistic, fully rigged human body (with fingers), dressed in the character's colour so you can tell people apart in any frame. Pick a body type in the Story bible: man, woman, tall, heavy, athletic, elderly man, elderly woman, teen, child, girl or boy. The app guesses one from the character description, and heights from the Cast lineup scale the body.
- **Poses:** in the 3D editor, click a character to choose a pose: stand, walk, run, sit, sit on the floor, kneel, crouch, lie down, arms crossed, point, hands up, on the phone, hands on hips, reach, head down. Poses go into the prompts ("Elias center frame, seated, in profile").
- **Pose by hand:** click **✋ Pose by hand** and drag the handles on the hands, feet, head and chest; elbows and knees bend naturally. **Mirror** flips a pose. **Enhance pose** has the AI make your rough pose more natural and expressive, and **Make it** builds a pose from words ("hands on head in despair").
- **Key poses and in-betweens:** turn on **Animate**, pose a character at two or more moments, and each pose becomes a key. **✦ in-betweens** on the character's timeline track has the AI add natural breakdown poses between your keys.
- **Your own rigs:** upload GLB, glTF (embedded) or FBX humanoids, such as Mixamo, Character Creator, VRoid, Unreal or Blender exports. The skeleton is detected automatically and the same poses work on it. Set the height, and flip the model if it faces backwards.
- **Tripo AI:** add your Tripo API key in **Settings → 3D models** (stored encrypted on your computer). Then, from a character's **3D body → Generate with Tripo AI**, build a textured, auto-rigged character from its reference image or description. Locations can generate a whole **3D set**, and the editor's **Add prop → Generate with Tripo AI** makes any prop. Generated models go into your local model library. If Tripo changes its API, adjust the connector settings there without updating the app.
- **AI blocking:** in the 3D editor, **AI blocking** has your AI engine read the scene and place every character (with poses) and the props, then re-frames the scene's shots. Undo with Ctrl+Z.

## Animation, directing, lighting and animatics

- **Mood board (Direction step):** drop reference images for style, lighting, color and composition. The app extracts a palette and builds a matching look for the previz. The AI studies the images to suggest the whole direction. Images marked *send* go to the video model as style references.
- **Keyframes for everything:** the editor timeline has a camera track and one track per character. Turn on **Animate**, move the playhead, then move or turn the camera or a character, or pick a pose, and a key is set. Drag keys to retime them; select one to delete it. Characters walk or run with a gait cycle between keys and blend smoothly between poses. Animation clips in uploaded models can be used too.
- **Direct with words (Direct tab):** describe the shot ("she walks in from the door and sits; slow push in, warm lamp light"). The AI blocks, animates, frames and lights it. Add a **reference frame** and the AI matches its framing, blocking and light (it's also sent with the prompt).
- **AI blocking from references:** places everyone and the props using the location photos and the shot's reference frame.
- **Lighting (Light tab):** 12 built-in HDRI environments, or upload your own (.hdr, .exr, or a 360 .jpg/.png). Adjust intensity, rotation, background and exposure. Add spot, point, soft-panel and sun lights, drag them in the director view, and set color, intensity, beam and softness. One-click setups: three-point, Rembrandt, split, silhouette, low key, high key, practical, moonlight, neon. Lighting is written into the prompts.
- **Animatics:** render the whole film, one scene or one shot to MP4 (or WebM) at 480p, 720p or 1080p and 24, 25 or 30 fps. Optional shot number and timecode burn-in, dialogue subtitles and scene title cards.

AI engines that can look at images: Claude Code, Codex (ChatGPT) and Gemini CLI.

## Voices, pacing and editing (Edit step)

- **Voices:** each speaking character gets a voice. **Computer voice** uses the voices built into Windows, macOS or Linux (free and offline, adjustable speed). **ElevenLabs** uses your API key, stored encrypted. **My voice** records you with the microphone: select a line, then click *Record my voice*.
- **Pacing:** *Voice all lines*, then *Fit shots to dialogue* sets every shot's length from its spoken lines, and the script becomes a timeline.
- **Timeline:** Picture, Dialogue and Music tracks with thumbnails and waveforms. Drag shots to reorder them, drag a shot's edges to trim the start or extend the end, and drag lines to re-time speech. The inspector sets a line's text (regenerate after editing), volume and speed, and a music clip's volume, fades and position. Space plays the cut with sound.
- **Export:** *Export video* renders the cut with the mixed sound (MP4 with AAC, or Opus where AAC is unavailable). *Export audio* saves the mix as WAV.

## Sets, sizes and the scene assistant

- **Location sets from photos:** add photos to a location and the AI builds its 3D set. It describes where each item sits in the main photo (left or right, how far back, which wall, and where the photo was taken from), and the app turns that into a floor plan with the photo's own perspective. Then it **matches the set to the photo**, like an artist modelling in Blender: the app renders the set from the photo's camera, shows the AI that render next to your photo, and the AI moves, resizes and adds pieces, building anything that isn't a standard piece (cottages, towers, a windmill, a bridge, a fireplace) from simple shapes in the photo's colours. This runs automatically, two rounds for an exterior and one for an interior (1-3 minutes per round with Claude Code); while it works, the location card shows the progress instead of the rough draft, and once done it shows the set from the photo's own camera with the photo in the corner; **Match photo again** in the set editor runs another. **Compare with photo** renders the set from the photo's viewpoint with your photo laid over it, so you can line pieces up. Write **What matters here** for a location (and per scene in Blocking) and the AI treats it as top priority when building the set, blocking and directing. This also runs automatically before shots are planned, blocked or directed, so every scene plays out in a space that matches your references. Fine-tune it in the **set editor**: a floor plan with draggable pieces, room dimensions and a live 3D preview. Its **Blocking** mode lets you pick any scene at that location and place, turn and pose the characters (plus scene props) on the plan before you shoot it. Every scene is auto-blocked when the set is built, and scenes you block by hand are never overwritten.
- **Every location starts furnished:** as soon as a location exists, it gets a starter set from its name and description (a kitchen gets counters, a table and chairs; a street gets a road, parked cars and street lamps), with the middle kept clear for the actors. Drop photos on the location and the AI replaces it with a set read from the photos; without photos, **Design set with AI** (also run automatically before the AI plans, blocks or directs a scene) designs one from the script. Your own edits are never replaced.
- **Exteriors and terrain:** an exterior location gets real ground instead of a room. In the set editor, start from a preset (flat field, rolling hills, cliff over the sea, beach, hill top, valley, desert dunes, street, forest clearing, snowy mountain), choose the ground (grass, dirt, sand, rock, snow, mud, asphalt, forest floor) and its roughness, and add hills, dips, slopes, cliff edges, water, paths and roads. **Haze** sets how much the distance fades (0 = none). When the AI builds an exterior from photos, it reads the terrain from them too. People, props and cameras stand on the ground, so a shot on a hillside frames correctly.
- **A 3D model as the location:** under **3D model of the location**, import a GLB or FBX (a scanned room, a Blender or Unreal set, a downloaded street), generate one with **Tripo from photo**, or pick a Sketchfab model. Set its size and turn, and hide the simple room walls if the model has its own.
- **Sketchfab:** connect your own account in **Settings → 3D models** with your API token (sketchfab.com → Settings → Password & API; stored encrypted). The set editor then searches free, downloadable Sketchfab models: **Replace piece** swaps the selected block on the plan for a real model at the same place and size, **Use as the whole location** makes a model the set, and **Upgrade pieces (Sketchfab)** swaps up to 10 furniture blocks at once for the top match, using the names the AI read from your photos. Downloads go into your model library and are reused. Every model keeps its author and licence, and **Export folder** writes them to `credits.txt`. Check each licence before you publish: some free models are Creative Commons *NonCommercial*.
- **Backdrops:** give a location what is seen behind the set: a **backdrop wall**, a **full-screen background** or a **360° surround** (panorama). Use the location photo, upload an image, or describe it and click **Create with ChatGPT (OpenAI)**, Gemini or Seedream, whichever image model is chosen in **Settings → Generation**. It needs that service's API key; for ChatGPT images that is an OpenAI API key (platform.openai.com), which is billed separately from a ChatGPT subscription.
- **Cast lineup:** an interactive 3D lineup of the whole cast against a height ruler, with a door, chair and car for scale. Set each character's height and build with sliders, or use **AI estimate sizes** (from descriptions, ages and full-body references). Heights drive the mannequins, framing (a child's close-up sits lower) and the AI's blocking.
- **Scene assistant (Assistant tab in the 3D editor):** chat with an on-set AI that acts on the scene through tools, like an MCP server built into the app. It can move and pose characters, set keyframes, frame and key the camera, add and move props, and set environments, lighting setups and individual lights. It sees the full scene state, reports each action, and anything it does can be undone.

## From plan to real footage

- **First-frame stills (3D editor → Frames):** an image model paints the shot's first frame from the previz layout plus your character, location and style references. Approve one and it becomes the start frame sent to Seedance (and the first reference in the prompt). You can also use your own image.
- **Takes:** import generated clips onto a shot (or generate them in-app with Seedance via BytePlus ModelArk), keep several, and mark the best. The Edit cut and its export use the real footage.
- **Fix this shot:** the AI compares the chosen take with the intended previz frames, lists what went wrong and rewrites the prompt for the next generation.
- **Model sheets and missing references (Story bible):** generate a front/side/back turnaround per character, and fill any empty reference slot. AI images are labelled as such.
- **Voice directing:** click **🎙 Talk** in the scene assistant and speak. Speech recognition is offline on Windows, or uses OpenAI or ElevenLabs. Replies can be spoken aloud.
- **Checks and helpers:** continuity flags (crossing the 180° line, jump-cut risk, subjects out of frame, length limits, missing references), AI coverage suggestions, scene versions, and a cost estimate once you set a price per second in the platform profile.

Keys for Gemini, OpenAI, BytePlus ModelArk and ElevenLabs go in **Settings → Generation** (stored encrypted). Model ids and endpoints there are editable.

## Prepare my film

On the **Script** page, **Prepare my film** has the AI draft everything in one go: the story bible (characters, costumes, locations), a set for every location, then blocking and shots for every moment of every scene. You start from a complete first version and change only what you want. It runs in the background (see the jobs panel) and keeps any shots you already made.

## The 3D location editor

**Story bible → Locations → Edit set → Edit in 3D** (or **Edit location** on the live camera) opens the location full screen, like a game-engine level editor:

- **Move around:** left-drag orbits, middle-drag pans, the wheel zooms. Hold the **right mouse button** to look around and fly with **W A S D** (Q E down and up, Shift faster). **F** frames the selected piece.
- **Select:** click a piece. **W** move, **E** turn, **R** scale with the gizmo (or the buttons and the Size slider). A piece dragged across a slope stays on the ground unless you lift it. **Delete** removes it, **Ctrl+D** duplicates it.
- **Add:** pick a block (table, chair, car, tree...) or one of **My 3D models** (or import a GLB / FBX / OBJ), then click where it goes: on the ground or on top of another piece (a lamp on a table). Hold Shift to place several.
- **Sculpt** (exterior locations): Raise, Lower, Smooth, Flatten and Roughen brushes, with size (**[** and **]**) and strength. Drag on the ground; Shift does the opposite. Locations with flat ground get **Add ground** first. Hand shaping covers the middle 80 m.
- **Paint ground:** grass, dirt, sand, rock, snow, mud, asphalt or forest floor (Shift+drag rubs it out).
- **Project** (camera projection): a photo or painted picture thrown onto the set's simple shapes from the camera it was taken from, like a slide projector. From that camera the set looks exactly like the picture; moving away shows real depth, because the picture sits on 3D shapes, and the characters' shadows fall on it. **Project the location photo** uses the photo's own camera. **Line up an image and project it** shows the image see-through over the view: move the view and set the lens until the set matches, then **Project it**. **Paint this view with AI** (needs an image engine) paints the view you are looking from in the look of the location photos and projects it. Up to 4 pictures per location; add views from other sides to cover what one picture can't see. Each can be turned off, removed, or looked through.

Every change is one `Ctrl+Z` step, and **Done** returns to where you were.

## A photo as the location

In the set editor (**Backdrop**), **The photo itself, lined up with its camera** (or **Use the photo as the set**) puts your location photo behind the 3D characters, lined up with the camera the photo was taken from, with the characters' shadows falling on it. It looks exact from that angle and close to it. Tick **Also show the built set pieces** to check that they line up.

## Shortcuts
**Directing:** `Ctrl+Enter` add the shot and go to the next moment · `Ctrl+Shift+Enter` add it and do another angle · `[` / `]` previous / next moment · `1` to `9` shot size (EWS to insert) · `Ctrl+Z` / `Ctrl+Shift+Z` undo / redo inside the shot you are building · in the live camera: `F` frame the selection, `W A S D` / `Q E` fly (Shift = faster), `Space` play, `Esc` leave full screen.

`Ctrl+S` save · `Ctrl+Z` / `Ctrl+Y` undo / redo · in the 3D editor: `Space` play, `G` move, `R` rotate, `T` scale (also in the directing page's free view, with the mouse over the view), `C` swap views, `Alt+←/→` previous / next shot, `Del` delete prop, `Esc` close.

Projects save as `.afilm` files. Everything is also autosaved and restored the next time you open the app.

## Code map
```
electron/main.cjs        desktop shell: runs AI CLIs, files, platform profiles, export
platforms/seedance.json  built-in Seedance profile
src/script/              PDF / Fountain / FDX / paste parsing
src/film/                film vocabulary, camera math, breakdown and shot logic
                         (beats.js: script moments, setup.js: per-shot setups, plan.js: building planned shots)
src/three/               3D world, interactive stage, thumbnail renderer, mannequins, terrain,
                         hand-held props (handProps.js), body tracking from video (capture.js),
                         location editor (locEditor.js), brushes (sculpt.js), camera projection (projection.js)
src/ai/                  engine registry, runner, AI tasks and prompts, Sketchfab
src/export/              platform prompt builder
src/views/               the screens (DirectorView.jsx: directing shot by shot)
public/mannequins/       the default rigged bodies (.glb)
public/mediapipe/        MediaPipe pose tracker (runs on your computer) for Act it out
tools/build_mannequins.py  rebuilds them from MakeHuman's CC0 data
```

## Credits
The on-device voice is [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0) and the speech recognition is OpenAI's [Whisper](https://huggingface.co/openai/whisper-base) (Apache 2.0), run with [Transformers.js](https://github.com/huggingface/transformers.js) and ONNX Runtime (MIT). Kokoro's pronunciation uses [phonemizer.js](https://github.com/xenova/phonemizer.js), which contains [eSpeak NG](https://github.com/espeak-ng/espeak-ng) (GPL 3.0).

The default mannequins are built from the [MakeHuman](https://github.com/makehumancommunity/makehuman) base mesh, body targets, skeleton and skin weights, which MakeHuman released under CC0 1.0. Models you download from Sketchfab keep their own Creative Commons licences; their credits are listed in `credits.txt` when you export.
