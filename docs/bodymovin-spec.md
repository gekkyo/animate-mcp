# Investigation report

**Question:** Remaining unread bodymovin 5.12.1 pieces relevant to Animate re-implementation: exporters (avd, smil, banner, rive, standalone, demo, standard), animationSegmenter, light layers, variableDeclarationHelper, keyframeBakerHelper. Summarize.

**Purpose:** Learning / building Lottie export for Adobe Animate

**Done when:** Each remaining unread component read and recorded as findings with evidence ids

## What we looked at

- App.js (script)
- CSInterfaceHelper.js (script)
- ExtensionLoader.js (script)
- FileLoader.js (script)
- ImageProcessorHelper.js (script)
- ProjectParser.jsx (text)
- animationSegmenter.js (script)
- annotationsManager.jsx (text)
- audioHelper.jsx (text)
- audioSourceHelper.jsx (text)
- avdExporter.jsx (text)
- bannerExporter.jsx (text)
- blendModes.jsx (text)
- bodymovin (directory)
- cameraHelper.jsx (text)
- dataHelper.jsx (text)
- dataManager.jsx (text)
- dataSourceHelper.jsx (text)
- demoExporter.jsx (text)
- effectsHelper.jsx (text)
- essentialPropertiesHelper.jsx (text)
- exporterHelpers.jsx (text)
- expressionHelper.jsx (text)
- expressions.js (script)
- extendScriptMiddleware.js (script)
- generalMiddleware.js (script)
- imageSeqHelper.jsx (text)
- index.js (script)
- keyframeBakerHelper.jsx (text)
- keyframeHelper.jsx (text)
- layerElement.jsx (text)
- layerStyleTypes.jsx (text)
- layerStylesHelper.jsx (text)
- layerTypes.jsx (text)
- lightLayerReport.jsx (text)
- main.50407a1f.js (script)
- main.js (script)
- manifest.xml (text)
- maskHelper.jsx (text)
- maskTypeResolver.jsx (text)
- maskTypes.jsx (text)
- messageTypes.js (script)
- renderManager.jsx (text)
- reservedPropertiesHelper.js (script)
- reservedPropertiesHelper.jsx (text)
- riveExporter.jsx (text)
- serverHelper.js (script)
- shapeHelper.jsx (text)
- shapeTypes.jsx (text)
- smilExporter.jsx (text)
- sourceHelper.jsx (text)
- standaloneExporter.jsx (text)
- standardExporter.jsx (text)
- textAnimatorHelper.jsx (text)
- textCompHelper.jsx (text)
- textHelper.jsx (text)
- textShapeHelper.jsx (text)
- timeremapHelper.jsx (text)
- transformHelper.jsx (text)
- valueAssignmentHelper.js (script)
- valueAssignmentHelper.jsx (text)
- variableDeclarationHelper.jsx (text)
- /Library/Application Support/Adobe/CEP/extensions/bodymovin

## What we found

### bodymovin 5.12.1 is a CEP panel for AEFT/AEFX only (host list; Illustrator/Animate/etc. commented out), MainPath ./index.html, ScriptPath ./jsx/hostscript.jsx, Node enabled.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_f84dbc6a2c0d16eafa26eed3db197f881fe1e8ef2b3a276c5fee2828196cbe01` — manifest.xml: lines 1–77 of 77 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/CSXS/manifest.xml)

### Exporter logic is ExtendScript in jsx/ (~170 files: renderManager, layerElement, utils/*Helper, reports/*, exporters/*). Also bundles lottie-web player variants (assets/player), a Node server (server/main.js, animationSegmenter.js, lottie_to_flare bundle, canvaskit) and AE .ffx/.aep templates. 3133 entries, 1018 JS, 372 JSON (mostly node_modules).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_149b48a27ee130cc5e970611bfeadef8a96445c565dbc1797975299f54fc5aaf` — bodymovin (directory) holds 2511 files in 3133 entries; 0 nested container(s). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin)

### Standard exporter writes <name>.json, copies raw assets to temp 'standard' then to destination; segmented mode dispatches bm:split:animation event to the Node side (animationSegmenter).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_8f2749305faf5111c01b06b830089278eaf0d92692e0d13c1c8e5a275aaa0f8d` — standardExporter.jsx: lines 1–140 of 144 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/standardExporter.jsx)

### Layer type enum: precomp0 solid1 still2 null3 shape4 text5 audio6 pholderVideo7 imageSeq8 video9 pholderStill10 guide11 adjustment12 camera13 light14 data15; adjustment is exported as ty=3 with isAdjustment flag. Shape item types: sh rc el sr fl gf gs st mm tm tw gr rp rd op pb zz.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_75c2fdff3814c3e12ddea20181099e11460719bc92d03025674d13417b8b3427` — layerTypes.jsx: lines 1–18 of 18 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/enums/layerTypes.jsx)
  - `ev_f7292d28976ba88f4ca788410fe8b7c65dbc4b126951b1faa01d8aa2058743ed` — shapeTypes.jsx: lines 1–20 of 20 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/enums/shapeTypes.jsx)
  - `ev_e01b1b501f6de06a4cfea0108563b9ecf26620bc977c7e7b3b18fd35bdaa814c` — layerElement.jsx: lines 1–200 of 225 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/elements/layerElement.jsx)

### Layer mapping in layerElement.prepareLayer: ddd=3D flag, ind=index, nm=name, parent=parent.index, tt=track matte (ALPHA1/ALPHA_INV2/LUMA3/LUMA_INV4), tp=matte layer index, td=is matte; light/placeholder/(audio unless enabled) layers skipped; guide and disabled layers not rendered.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_e01b1b501f6de06a4cfea0108563b9ecf26620bc977c7e7b3b18fd35bdaa814c` — layerElement.jsx: lines 1–200 of 225 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/elements/layerElement.jsx)

### Transform ks: o opacity, r rotation (3D: rx ry rz or), p position (separate dims -> {s:true,x,y,z}), a anchor, s scale; ao=auto-orient along path; skipDefaultProperties drops default values (o=100, r=0, p/a=0, s=100).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_ff9fcf2539a3f7dd2ce79c6fadc5e573e5578bcbcb21bcc5e6550d04ae68965c` — transformHelper.jsx: lines 1–103 of 103 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/transformHelper.jsx)

### Keyframe export (keyframeHelper): segment fields t (time*frameRate), s start, e end, h hold, i/o bezier ease handles {x,y} derived from AE influence (in x=1-influence/100, out x=influence/100), to/ti spatial tangents; property wrapper a (animated 0/1), k, ix=propertyIndex.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_d84cf0b31d11be25b089d907a0a8160c14178fea5a86cf694e0fc36981118916` — keyframeHelper.jsx: lines 1–490 of 490 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/keyframeHelper.jsx)

### Shape item mapping (shapeHelper.iterateProperties, ty codes from shapeTypes). Common on every item: nm=sanitized name, mn=matchName, hd=!enabled (disabled/hidden), ln/cl from name attributes, ix=propertyIndex (mn/ix/np/cix dropped when ignoreExpressionProperties). Path 'sh': ind, ix, ks=keyframes('Path'); vertex counts equalized across keyframes (addVertices); Shape Direction==3 reverses path (i/o/v swapped). Rect 'rc': d=Shape Direction, s=Size, p=Position, r=Roundness. Ellipse 'el': d, s=Size, p=Position. Star 'sr': sy=Type, d, pt=Points, p, r=Rotation, or=Outer Radius, os=Outer Roundness, and for sy==1 ir=Inner Radius, is=Inner Roundness.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_81a9f969034ee9f258bd867532dc7b7c72e4695b4c7b4168c3dcccb7655449a7` — shapeHelper.jsx: lines 1–600 of 600 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/shapeHelper.jsx)
  - `ev_f7292d28976ba88f4ca788410fe8b7c65dbc4b126951b1faa01d8aa2058743ed` — shapeTypes.jsx: lines 1–20 of 20 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/enums/shapeTypes.jsx)

### Paint mapping (shapeHelper). Fill 'fl': c=Color, o=Opacity, r=Fill Rule, bm=blend mode. Stroke 'st': c, o, w=Stroke Width, lc=Line Cap, lj=Line Join, ml=Miter Limit (only if lj==1), bm, d=dash array. Gradient fill 'gf': o, r, bm + gradient data; gradient stroke 'gs': o, w, lc, lj, ml (+ml2 keyframed), bm, d + gradient data. Gradient data: g={p:stop count from bm_ProjectHelper.getGradientData, k:keyframes('Colors')}, s=Start Point, e=End Point, t=Type, and for t==2 h=Highlight Length, a=Highlight Angle. Dashes: for each animatable property of 'Dashes' -> {n:'d'|'g'|'o' (Dash/Gap/Offset by matchName), nm:lowercased name w/o spaces, v:keyframes}.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_81a9f969034ee9f258bd867532dc7b7c72e4695b4c7b4168c3dcccb7655449a7` — shapeHelper.jsx: lines 1–600 of 600 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/shapeHelper.jsx)

### Group/modifier mapping (shapeHelper). Group 'gr': it=[children..., tr], nm, np=Contents.numProperties, cix=Contents.propertyIndex, bm, ix. Group transform appended last in 'it' as {ty:'tr', p=Position, a=Anchor Point, s=Scale, r=Rotation, o=Opacity, sk=Skew & sa=Skew Axis (only if Skew.canSetExpression), nm}. Repeater 'rp': c=Copies, o=Offset, m=Composite, ix, tr={ty:'tr', p,a,s,r, so=Start Opacity, eo=End Opacity, nm}. Merge 'mm': mm=Merge Type. Trim 'tm': s=Start, e=End, o=Offset, m=Trim Multiple Shapes, ix. Twist 'tw': a=Angle, c=Center, ix. Rounded corners 'rd': r=Radius. Offset path 'op': a=Amount, lj=Line Join, ml=Miter Limit (keyframes). Pucker&Bloat 'pb': a=Amount. ZigZag 'zz': s=Size, r=Ridges per segment, pt=Points. For text layers (isText) only sh/gr/mm items are exported and group transform is omitted.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_81a9f969034ee9f258bd867532dc7b7c72e4695b4c7b4168c3dcccb7655449a7` — shapeHelper.jsx: lines 1–600 of 600 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/shapeHelper.jsx)
  - `ev_f7292d28976ba88f4ca788410fe8b7c65dbc4b126951b1faa01d8aa2058743ed` — shapeTypes.jsx: lines 1–20 of 20 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/enums/shapeTypes.jsx)

### Post-processing in shapeHelper: exportShape sets layerOb.shapes from layer 'ADBE Root Vectors Group' (stretch=layerOb.sr||1; gradient path = [comp name, layer name, ...group names]); then removeUnwantedMergePaths drops a square non-animated container path that is followed by Merge mm==4 (Intersect). Disabled items are skipped unless includeHiddenData. Items not in the type table (e.g. unknown matchNames) produce no output.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_81a9f969034ee9f258bd867532dc7b7c72e4695b4c7b4168c3dcccb7655449a7` — shapeHelper.jsx: lines 1–600 of 600 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/shapeHelper.jsx)

### renderManager pipeline: render(comp,...) resets helpers, creates temp folder, applies settings, then builds root exportData {v=version, fr=frameRate, ip=workAreaStart*fr, op=(workAreaStart+workAreaDuration)*fr, w, h, nm, ddd=0 (set 1 if any layer ddd==1), assets[], comps[], fonts[], layers[], markers[], slots{}, props{}, metadata?}. createLayers calls bm_layerElement.prepareLayer per layer (comp.layers[i+1]), applies hiddens/guideds settings (render=true, hd=true), pushes {data,layer,framerate,range} to pendingLayers, restoreParents() converts non-rendered parents into null layers (ty=layerTypes.nullLayer, drops tt/td), checkLayerSource, recurses into precomps (layerData.layers) when deepTraversing and compId present, text layers trigger textShapeHelper/searchFolderAndCharacter. Then exportExtraComps (comps[] entries {id,nm,xt:1,w,h,layers}), exportCompMarkers (markers[]: tm=keyTime*fr, cm=comment, dr=duration*fr), exportMotionBlur (mb {sa,sp,spf,asl}, only with notSupportedProperties setting), exportEssentialProps (slots).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_a8b501dafb4adde28c9101c59502353c7443239f46090f1f4523f979c82f3c90` — renderManager.jsx: lines 1–680 of 680 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/renderManager.jsx)

### renderManager execution order: pendingLayers is popped one at a time via renderNextLayer scheduled with app.scheduleTask(...,20ms); each calls bm_layerElement.renderLayer(nextLayerData, hiddens, cb) which fills the layer (shapes etc.); when empty: removeExtraData (clearUnrenderedLayers drops render===false layers recursively, incl. precomp .layers), sourceHelper.exportImages -> imagesReady -> checkFonts (glyphs setting -> fonts.list {fName,fFamily,fStyle} + chars; else bm:render:fonts event) -> saveData (needs expressions & fonts ended) -> bm_dataManager.saveData + assetsStorage.storeAssets -> dataSaved -> checkProcesses (also waits for optional report) -> bm:render:update finished. Layer time range per layer = [max(compRange0,inPoint), max(in,min(compRange1,outPoint))] unless bakeBeyondWorkArea; precomp ranges propagated by updateLayersRange.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_a8b501dafb4adde28c9101c59502353c7443239f46090f1f4523f979c82f3c90` — renderManager.jsx: lines 1–680 of 680 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/renderManager.jsx)

### layerElement.renderLayer (lines ~152-225): skips render===false; sr=stretch/100; for non-camera/audio/data layers calls exportTransform, exportMasks, exportEffects, exportStyles (layerStylesHelper), exportTimeremap; then by type: shape->shapeHelper.exportShape (name containing '::AutoFlop' sets is_rubberhose_autoflop); solid-> sw,sh=source size, sc=hex of mainSource.color; text->textHelper.exportText; precomp-> w,h; imageSeq->exportStills; camera/audio/data -> own helpers. Then ip=inPoint*fr, op=outPoint*fr, st=startTime*fr, ct=1 if collapseTransformation (audio: st=ip); with notSupportedProperties: cp, mb=true; bm=blend mode. Blend (blendModes.getBlendMode, bm): normal0 multiply1 screen2 overlay3 darken4 lighten5 colorDodge6 colorBurn7 hardLight8 softLight9 difference10 exclusion11 hue12 saturation13 color14 luminosity15 add16 hardMix17 (classic dodge/burn map to 6/7; unlisted modes->0). Shape-item blend uses getBlendModeShape over a separate numeric enum (NORMAL1,DARKEN3,MULTIPLY4,COLOR_BURN5,...,HARD_MIX21,DIFFERENCE23,EXCLUSION24,HUE26..LUMINOSITY29); linear burn/darker/lighter color/linear dodge/linear/vivid/pin light fall to 0.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_df5db0e71325b3dcc66aeb329bbbf58b171c87903e17c870617a93130560282e` — layerElement.jsx: lines 151–192 of 225 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/elements/layerElement.jsx)
  - `ev_43f9dae542fb281769b3aeef13d966c4481baa8896fd235fddf5a344d10e1871` — blendModes.jsx: lines 1–177 of 177 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/helpers/blendModes.jsx)

### Masks (maskHelper.exportMasks, maskTypeResolver, maskTypes): layerData.hasMask=true, masksProperties[] each {inv=inverted, mode: n none/a add/s subtract/i intersect/l lighten/d darken/f difference (other->undefined), pt=keyframes(maskShape) (vertex count equalized via shapeHelper.checkVertexCount), o=Mask Opacity, x=Mask Expansion, f=Mask Feather only if notSupportedProperties, nm}. Text-on-path sets the referenced mask mode to 'n'.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_9380f0bd63ec08271b33b6678ba441806d2ea947795b83fb629544354b584eba` — maskHelper.jsx: lines 1–40 of 40 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/maskHelper.jsx)
  - `ev_95b9e82bcb7b6ae3bd18931c172dbebb1d189a9909e1d5f6f371fd05960f9520` — maskTypeResolver.jsx: lines 1–28 of 28 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/helpers/maskTypeResolver.jsx)
  - `ev_a0b5d456a2b8ec9231684edd91280c1e8590b86f30b3dc00cd4b1334894c5a4f` — maskTypes.jsx: lines 1–9 of 9 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/enums/maskTypes.jsx)

### Text layer export (textHelper.exportText, textAnimatorHelper): layer.t={d:{k:[{s:doc,t:time*fr}],sid? essentialProp slot},p:{},m:{},a:[animators]}. Operates on a duplicated layer with animators removed and expression disabled. Doc fields s: s=fontSize, f=font name (also registers font via sourceHelper.addFont), t=text (allCaps->uppercased,ca=1; smallCaps->ca=2; else ca=0), j justification 0 left/1 right/2 center/3-6 full-justify variants (last line left/right/center/full), tr=tracking, lh=leading or derived from baselineLocs (fallback 1.2*size), ls=baselineShift, fc=fill color rounded 3dp if applyFill, sc/sw stroke color/width + of=strokeOverFill (if also fill), sz/ps=boxTextSize/boxTextPos if box text; extra props merged from annotationsManager.searchTextProperties. Path options 'ADBE Text Path Options' p:{m=mask index-1,f First Margin,l Last Margin,a Force Alignment,p Perpendicular,r Reverse}. More options m:{g=Anchor Point Grouping,a=Grouping Alignment}. Animator a[]: {nm,s=selector,a=animatable props}. Selector (range): t=0, xe=Max Ease, ne=Min Ease, a=Max Amount, b=Based On(Range Type2), rn=Randomize, sh=Shape, sm=Smoothness, s/e/o = start/end/offset (percent props if units==1 else Index props; s,o only if isModified), r=range units. Expressible selector: t=1, b, expression from Expressible Amount via expressionHelper. No selectors -> default full-range {t:0,xe0,ne0,a100,b1,sh0,s0,e100,o0}; array form only if >1 selectors and notSupportedProperties, else first only. Animator props a: a anchor3D, p position3D, s scale3D, r rotation, rx, ry, o opacity, fc fill color, fh/fs/fb fill hue/sat/bright, sc stroke color, sh/ss/sb stroke hue/sat/bright, sw stroke width, fo fill opacity, so stroke opacity, t tracking, sk skew, sa skew axis, bl blur, ls line spacing (only properties with canSetExpression).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_1c0f66ac3fd0e8d779096904813fe6695b6ac74c8f3d7c4320a2cb6051a923a1` — textHelper.jsx: lines 1–257 of 257 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/textHelper.jsx)
  - `ev_9c12013c8ed0356bb2ecd1e3ec941cf60eb65da75fc62fb25fbe353da7323e8d` — textAnimatorHelper.jsx: lines 1–200 of 200 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/textAnimatorHelper.jsx)

### Assets (sourceHelper): sources de-duplicated by item.source: images id 'image_N' (or source name if shouldUseSourceNames / annotation sourceAsId), videos 'video_N', image sequences 'sequence_N' with stills 'imgSeq_N'/'<name>_N', audio via audioSourceHelper, data via dataSourceHelper. Asset record {id,w,h,u:'images/',p:filename,e:0 (1 when base64-inlined: p=data URI,u:''),fileId, sid? essential-property slot; stills add t:'seq'}. Filename: originalNames -> sanitized (A-Za-z0-9._- else '_', dup suffix _N) else 'img_N'/'seq_N_M'/'vid_N' + ext (png, or original ext if copyOriginalAsset). Raster path: temp comp (min 4px) with the source added to AE render queue, output module template '_HIDDEN X-Factor 8 Premul' (PNG+alpha), workaround for AE '00000' filename suffix bug (fixBugNameFile), then event bm:image:process to Node side (compress -> may change to jpg, or encode inline); imageProcessed continues; saves throttled to one per second (scheduleNextSaveImage) and via app.scheduleTask. Videos are file-copied. Skipped entirely if shouldSkipImages; reuse via assetsStorage if shouldReuseImages; aborts if render queue busy (bm:alert). Fonts: addFont dedups on name/family/style -> {name,family,style,[location 'images/font_N',originalLocation] when bundle fonts & font file exists}; getFonts feeds renderManager.checkFonts. Order: images -> sequences -> videos -> audio -> data -> finishImageSave (restore render queue) -> renderManager.imagesReady.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_8c98444705a258f78fd0fd94bc90ec15db579d9ddb3b51d0df5bd048ed9c73b7` — sourceHelper.jsx: lines 1–700 of 785 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/sourceHelper.jsx)
  - `ev_8cb2f91f4d1ca1a4bf3da56a6ca648a87a25b8d6a6a6c96a969775d50e642957` — sourceHelper.jsx: lines 561–785 of 785 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/sourceHelper.jsx)

### Effects (effectsHelper.exportEffects -> layer.ef[]): only enabled effects (or all if includeHiddenData); annotation effects skipped (annotationsManager.isAnnotation); layer.annots reserved but unused. Effect object {ty,nm,np=numProperties+1,mn=matchName,ix,en=enabled?1:0,ef:[child props]}. Effect ty codes: control types slider0 angle1 color2 point3 checkbox4 group5 noValue6 dropDown7 customValue9 layerIndex10 maskIndex11; known built-in effects by matchName: Tint 'ADBE Tint'20, Fill 'ADBE Fill'21, Stroke 'ADBE Stroke'22, Tritone23, Pro Levels 'ADBE Pro Levels2'24, Drop Shadow25, Radial Wipe26, Displacement Map27, Set Matte3 'ADBE Set Matte3'28, Gaussian Blur 'ADBE Gaussian Blur 2'29, Twirl30, Mesh Warp 'ADBE MESH WARP'31, Ripple32, Spherize33, FreePin3 34, Geometry2 35; any other effect -> ty 5 (group). Children by propertyValueType: NO_VALUE->{ty6,v:0}; OneD->slider(0) or dropdown(7) if LINEAR interpolation invalid; COLOR->2; CUSTOM_VALUE->9 (exports empty {}); LAYER_INDEX->10; MASK_INDEX->exported with ty 10 (copy of layer index); else->point(3). Control children {ty,nm,mn,ix,v=keyframes(prop)}. Nested groups recurse; 'Compositing Options', 'ADBE Effect Built In Params' and NAMED_GROUP are skipped; FreePin3 sub-groups recurse specially. ADBE Easy Levels2 is converted to a full Pro Levels2 tree (37+ ef entries, per-channel RGB/R/G/B/Alpha by setting the channel dropdown through setValue — mutates the project temporarily); ProLevels and HUE SATURATION effects are 'selected' and the channel dropdown is refreshed first (side effects on AE project during export).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_0d8777f48742cd968ef7067780fae037a0ecd0d138c2cba5d768321ef98d6e6c` — effectsHelper.jsx: lines 1–700 of 750 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/effectsHelper.jsx)
  - `ev_04595288f24c1ea214a030f3c80465c06f12faa16234f91110274cf576b18766` — effectsHelper.jsx: lines 696–750 of 750 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/effectsHelper.jsx)

### Glyph/char export (textShapeHelper; runs when glyphs setting on): creates helper comps 'bm_charHelper' and 'bm_fontHelper' in the AE project (removed by removeComps). Per unique (char,font,style) chars[] entry {ch,size,font,style,w=advance,data,fFamily,t?}. Char advance w = width('chch') - width('ch') at size 100 (space/tab use 'i'+ch+'i' vs 'ii'); glyph outline = text layer converted to shapes via app.executeCommand(3781) ('Create Shapes from Text'), then shapeHelper.exportShape(shapeLayer, data, fr=1, isText=true), keeps only first shape group and strips items without ks. CR/ETX/NBSP/BOM chars -> w=0. Surrogate pairs handled. Chars extended with textCompHelper.getCharsFromFont. If character metadata exists (textCompHelper.findCharacterData: user-provided comp per character) -> t=1, w=advance, data={refId:comp id, ip0,op99999,sr1,st0, ks default transform with p=[-x,-y,0]}. Font ascent: fonts.list[i].ascent = 250 + rect.top + rect.height + baselineShift measured from 'm' box text at size 100. Failure on a char -> alert 'Character could not be created'. Chars result goes to renderManager.setChars.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_5138234ec8193492fa66d983544efb3f462119302c4071bb0e4bc32a441847ac` — textShapeHelper.jsx: lines 1–305 of 305 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/textShapeHelper.jsx)

### dataManager.saveData(data,destPath,config,cb): deleteExtraParams (drop fonts/chars if no fonts; chars dropped unless settings.glyphs; assets[].fileId cleared; layers with _excluded removed recursively; layer internals isValid,isGuide,isAdjustment,render,enabled deleted), then separateComps (precomp layers with compId are hoisted into data.comps as {id,nm,fr,pfr,layers} recursively; layer keeps refId only; compId/layers/compName/frameRate/preserveNestedFrameRate deleted), moveCompsToAssets (data.assets = assets.concat(comps); comps deleted -> Lottie assets hold both images and precomps). Serialization: JSON.stringify (pretty with tab if shouldPrettyPrint, else newlines stripped). Main file '<name>.json' added to bm_fileManager under 'raw'. Then all 7 exporters invoked in parallel: avd, smil, banner, demo, rive, standard, standalone (each reports via onResult; failed -> alert about 'Allow Scripts to Write Files and Access Network'); callback fires when none IDLE. saveReport writes report.json.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_8c60758685ee8ce953b2536c77b9b676d8476f835a716b11bbfbff47e803029d` — dataManager.jsx: lines 1–222 of 222 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/dataManager.jsx)

### Layer styles (layerStylesHelper.exportStyles -> layer.sy[]; enabled styles only; each {ty,nm,...} all values via keyframes): ty stroke0 {c,s}; dropShadow1 {c,o,a=angle,s=blur size,d=distance,ch=choke,bm,no=noise,lc=layerConceals}; innerShadow2 {c,o,a,s,d,ch,bm,no}; outerGlow3 {c,o,s,r=range,ch,bm,no,j=jitter}; innerGlow4 {c,o,s,r,sr=source,ch,bm,no,j}; bevelEmboss5 {bs style,bt technique,sr depth,bd direction,s size,sf soften,ga useGlobalAngle,a angle,ll altitude,hm/hc/ho highlight mode/color/opacity,sm/sc/so shadow mode/color/opacity}; satin6 {bm,c,o,a,d,s,in=invert}; colorOverlay7 {bm,c,so=opacity}; gradientOverlay8 {bm,o,gf=gradient,gs smoothness,a angle,gt type,re reverse,al align,s scale,of offset}. Style bm here is the raw AE mode2 property value, not the 0-17 blend table. Note bevelEmboss calls generalUtils.iterateProperty (debug leftover).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_4abbb270824e4a4ec853816631e8bda6e4f7b8c2ed70aaccd1cf42a7706eb1d6` — layerStylesHelper.jsx: lines 1–258 of 258 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/layerStylesHelper.jsx)
  - `ev_7f8d021a7a37cac55aae564cac639576b51f464055676f35be484a17ca943f3c` — layerStyleTypes.jsx: lines 1–11 of 11 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/enums/layerStyleTypes.jsx)

### Misc layer exporters: timeremap -> layer.tm = keyframes('Time Remap') when timeRemapEnabled (timeremapHelper). Camera (cameraHelper, ty13): pe=keyframes(Camera Zoom), ks={a anchor (if canSetExpression), p (separated -> {s:true,x,y,z}), or=Orientation, rx,ry,rz=Rotate X/Y/Z}. Image sequence layer (imageSeqHelper): ty converted to precomp(0), w,h; with compId, layers[] = one still layer per frame {ty:2 still, sc:'#00ffff', refId:sequence stills id, ks default transform, ip=i, st=i, op=i+1 (last frame i+2), sr:1, bm:0}, so a sequence becomes a precomp of 1-frame-per-unit stills (comp frame rate independent).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_07d7f238ceb318c467d94b21a3944f9bad436ec2a000941e458663c7c1584160` — timeremapHelper.jsx: lines 1–20 of 20 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/timeremapHelper.jsx)
  - `ev_cc5e1ac02eae5a388f19120623f52b8952dfe2ec14d63ca4820d69fdfa7fa638` — cameraHelper.jsx: lines 1–32 of 32 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/cameraHelper.jsx)
  - `ev_da6f79dffef0f77434e233bd4516f406c5d5d8d448bdddf84c68f971382253a6` — imageSeqHelper.jsx: lines 1–59 of 59 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/imageSeqHelper.jsx)

### Audio (audioHelper, audioSourceHelper): audio layer export adds data.au={lv:keyframes('Audio Levels')} unless shouldRasterizeWaveform (then nothing: levels are baked into the render). Audio asset: id 'audio_N' (not de-duplicated, one per layer), asset {id,u:'images/',p:name,e:0,fileId,t:2}; name via original-name sanitizer or 'aud_N'+'.mp3'. Pipeline: duplicate containing comp ('__bodymovin_copy'), delete all other layers, set work area to layer in/out, (if !rasterizeWaveform clear Audio Levels keys and set [0,0]), add to render queue, apply output module template from settings.getAudioBitRateTemplate() (installed from assets/templates/__bodymovin_sound_template_2018.aep if missing), render to raw/images/<name>; on DONE optionally send bm:image:process (assetType 'audio', no compression) for base64 inline (e=1,u:''), else scheduleNextSave (one render per wall-clock second). Mutates the AE project temporarily (imports template, duplicates comp, render queue backup/restore).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_8ac03a0af9664a404675f83321cdd2216274f31ef8c1ec8fe442b6feeea88f5d` — audioHelper.jsx: lines 1–1 of 28 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/audioHelper.jsx)
  - `ev_4de826db04f59e18bd14b8ac307d1d9fd41f2db45c9c4a160d67718ae87fb8fa` — audioSourceHelper.jsx: lines 1–1 of 362 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/audioSourceHelper.jsx)

### Data layers (dataHelper, dataSourceHelper): layer.ty=15 data layer exports nothing in dataHelper.exportData (empty stub). dataSourceHelper de-duplicates by item.source, id 'footage_N'; the source file is copied verbatim (file.copy) to raw/images/<name> (default name 'footage_N.json'); asset {id,u:'images/',p,e:0,fileId,t:3}. No inline/encode path.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_85673c2b1b68181bd8862f3c5f00816f3bc64db0cc3f4852af1703205e1ebb75` — dataHelper.jsx: lines 1–1 of 19 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/dataHelper.jsx)
  - `ev_d86702053ac6449b8c6b8d8a68c9e7ab266ef4d6681e9003b3dd3d4bb69ced52` — dataSourceHelper.jsx: lines 1–1 of 171 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/dataSourceHelper.jsx)

### layerElement.checkLayerSource (refId assignment): precomp -> sourceHelper.checkCompSource; if already known layer.refId=that id, else new compId ('comp_N', or comp name if shouldUseCompNamesAsIds), plus compName, frameRate, preserveNestedFrameRate(1|undefined), refId=compId, registered via setCompSourceId. still->checkImageSource; imageSeq->searchSequenceSource/addSequenceSource (refId and compId = sequence id); video->checkVideoSource; audio->checkAudioSource; data->dataSourceHelper.checkDataSource. Skipped when layer.render===false.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_29317ebb338f2601c81458e9e2fe1f59125f1b250b95d2e0cf152430c64fd7df` — layerElement.jsx: lines 1–1 of 225 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/elements/layerElement.jsx)

### Gradient stops (ProjectParser.getGradientData): ExtendScript cannot read gradient stops, so bodymovin reads the saved .aep project file as TEXT (app.project.file; '<no file>' if unsaved), locates the shape by navigating group/layer names in the file string (name+'LIST', ' LIST', or bare), then 'ADBE Vector Grad Colors' and the next '<prop.map' ... '</prop.map>' chunk, parses it as E4X XML and walks prop.list/prop.pair arrays: opacity stops [pos,midpoint,value] and color stops [pos,mid,r,g,b] (color stops sorted by position). Output per keyframe: c=[[pos,r,g,b]...] and o=[[pos,opacity]...] with an inserted midpoint stop between neighbors (pos=p0+(p1-p0)*midpoint, value = average) rounded 3dp; o present only if some opacity != 1. Fallback when no gradient data / out of range: c=[[0,1,1,1],[1,0,0,0]] (white to black). Implication: gradient export requires a saved project and is fragile to project XML layout.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_121eff887a54e2403515deefe2149428dfc305cacb1649c22426a99f49ca0df9` — ProjectParser.jsx: lines 1–1 of 230 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/ProjectParser.jsx)

### Expressions: expressionHelper.checkExpression(prop, returnOb) for enabled, error-free expressions != 'value': sends event bm:expression:process {id,ob,text} to the panel/Node side (handler not located in this pass; panel bundle static/js/main.*.js unread) and tracks pending ids; saveExpression(data,id) writes back: isStatic -> a=0,k=text; else if !hasFailed -> ob.x=text (the Lottie 'x' expression string). shouldBakeExpression: enabled+valid and (setting shouldBakeExpressions OR expression contains 'lottie:bake'). Baking (keyframeBakerHelper.bakeExpressions): sample prop.valueAtTime every frame across renderHelper.getCurrentRange(); keys {s:[value],t:time*fr+index,i/o: linear ease templates keyed by propertyValueType}; shapes sampled as {i:inTangents,o:outTangents,v:vertices,c:closed} rounded 3dp; drops intermediate keys that are equal or collinear (slope compare tolerance diff<=1e-5 or <0.1%), trims duplicate first/last key; returns {k:keyframes}.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_5d63214fbc5abfb7d2bd965b75275e808bec67eee5a3adc0138e236585f8edc4` — expressionHelper.jsx: lines 1–1 of 94 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/expressionHelper.jsx)
  - `ev_e832ff19423d8c6ec1ae7712d79b0e8a793efa391d141095b4b2f2459952e78a` — keyframeBakerHelper.jsx: lines 1–1 of 241 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/expressions/keyframeBakerHelper.jsx)

### CORRECTION: the $bm_rt assignment target is observed. valueAssignmentHelper.assignVariable rewrites the final expression statement (also in if/else, switch cases, try/catch bodies) to `$bm_rt = <expr>` (AssignmentExpression with left Identifier '$bm_rt'; SequenceExpression: last element); expressions.js process() prefixes 'var $bm_rt;\n' to the escodegen output. reservedPropertiesHelper rewrites free position/scale/anchorPoint/rotation to $bm_transform.<name>. Helpers run in the panel (src/helpers/expressions, bundled in main.50407a1f.js) via the processExpression saga.

- **Confidence:** Worked it out (derived)
- **Evidence:**
  - `ev_e6863422ac7489ee4fb05cf26a069625308f7e49469e3e82a24ad0ca871b6d85` — expressions.js: lines 401–589 of 589 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/sources/main.50407a1f/src/helpers/expressions/expressions.js)
  - `ev_3237d4846954553eddb5c6e4b0e3674732b8988b100573e181d69b15281ad3bb` — main.50407a1f.js: lines 101431–101480 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)
  - `ev_65440f43fb25601ae8d9a007b525417f932e4411893576ebdedf8a114ee0922a` — main.50407a1f.js: lines 107581–107670 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)

### Essential properties (essentialPropertiesHelper, enabled by settings shouldExportEssentialProperties / ...AsSlots): addCompProperties walks comp.essentialProperty (matchNames 'ADBE Layer Source Alternate' -> source, 'ADBE Layer Overrides Group' -> group, 'ADBE Text Document' -> text doc via textHelper.exportTextDocumentData filtered by '|' separated keys font/size/color/justification/text/all caps -> f/s/fc/j/t/ca, else property keyframes via essentialPropertySource if name starts with '#'). exportProperties -> root slots {id:{p:value,t:type}}; t codes Color1 Point2 Scale3 Float4 Asset50 Undefined99 chosen from a matchName table (e.g. 'ADBE Opacity'->4, 'ADBE Position'->2, 'ADBE Scale'->3, fill/stroke color->1); searchAsset adds asset slots (t=50, p=clone of asset record without fileId). Properties/assets matching a slot get sid in the export (slots{} at root, fnd_12).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_c7448812813097052bed23f7ecdf0de1b3898e09b32bd18b1c45e115a5543e23` — essentialPropertiesHelper.jsx: lines 1–1 of 345 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/essentialPropertiesHelper.jsx)

### Annotations (annotationsManager): bodymovin pseudo-effects applied to layers as in-project controls: text 'Pseudo/Bodymovin Text Props 4..7' (assets/annotations/bodymovin_text_props_7.ffx) and asset 'Pseudo/Bodymovin Asset Props' (bodymovin_image_props.ffx), applied via presetHelper. Text props -> text doc fields (v7): -0001 vj vertical align (value-1+3), -0002 rs resize behavior (v-1), -0003 m multiline (if v!=1, v-2), -0004 mc max chars, -0005 mf min font, -0006 xf max font, -0007 lj line join (1->1 else v-1), -0008 xl; older versions map to the same keys. Asset props: -0001 originalAsset, -0002 sourceAsId, -0003 copyAsset, -0004 enableCompression, -0005 compression, -0006 includeInJson, -0007 usePreviousExport (dropdown value 1 -> false). Enabled annotation effects are read by searchTextProperties/searchAssetAnnotationInLayer and are excluded from exported ef[] (fnd_18).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_3c8bb8e6a713868a3a3eb101edc970921b8fbdb8270c7c60f4a75be7634322ee` — annotationsManager.jsx: lines 1–1 of 368 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/annotationsManager.jsx)

### textCompHelper (replace characters with comps, setting shouldReplaceCharactersWithComps): looks for a project FolderItem named '<fontFamily>-<fontStyle>'; each comp inside is one character (comp.name = char, w/h from comp, id 'fontComp_N'); optional comp marker comment 'font\r\nx:..\ny:..\nadvance:..' gives textData. findCharacterData(textDocument,char) feeds textShapeHelper (fnd_19, t=1 char entries); getCharsFromFont returns the concatenated comp names to extend chars list.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_a7e793f2e23bd543dc46287eeec8ec8022fef4318bb10331e83b79d56cad0c7e` — textCompHelper.jsx: lines 1–1 of 182 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/textCompHelper.jsx)

### Panel receiver for bm:expression:process (src/App-level listener, pretty main.50407a1f.js L3841): CSInterfaceHelper.addEventListener parses ev.data (JSON if string) and dispatches renderActions.processExpression(data); on exception it calls evalScript('$.__bodymovin.bm_bannerExporter.splitFailed()') (copy-paste of banner handler, observed). Saga processExpression (L107638) calls helpers/expressions process(action.data.text) then CompositionsProvider.expressionProcessed(action.data.id, result); on error it calls expressionProcessed(id, {}). expressionProcessed (L4044) = sendAsyncCommand('$.__bodymovin.bm_expressionHelper.saveExpression', [data, id]) back to ExtendScript.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_8cabe6e4a4f15f4e1e228f72b4469bedd2b9a1cf03b57d61080fa5e044b91322` — main.50407a1f.js: lines 3831–3890 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)
  - `ev_65440f43fb25601ae8d9a007b525417f932e4411893576ebdedf8a114ee0922a` — main.50407a1f.js: lines 107581–107670 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)
  - `ev_5b7a9f06445eddbad2ba7c06b5c905460ef9303cad2aff8ec82ebd7189185849` — main.50407a1f.js: lines 4011–4070 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)

### Expression rewrite pipeline (src/helpers/expressions/expressions.js process(str)): 'use javascript' substring disables operator rewriting; text fixups (Ease and Wizz / Khanyu key(1)[n] -> .length, else-on-new-line, throw ';', '.name' -> '._name'); constant literal/array-of-literals -> {isStatic:true,text:eval(str)}; else esprima.parse (tokens,range,comment) -> binary + - * / % -> $bm_sum/$bm_sub/$bm_mul/$bm_div/$bm_mod, unary minus -> $bm_neg, instanceof Array -> $bm_isInstanceOfArray, += / -= expanded, eval(x)->eval([x][0]); reservedPropertiesHelper; valueAssignmentHelper ($bm_rt = last expr); escodegen.generate, prefixed 'var $bm_rt;\n' -> {isStatic:false,text}; any throw -> {isStatic:false,hasFailed:true,text:''}. Panel preview player (embedded lottie-web) runs it as eval('[function _expression_function(){'+val+';scoped_bm_rt=$bm_rt}]')[0] (L101451).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_e6863422ac7489ee4fb05cf26a069625308f7e49469e3e82a24ad0ca871b6d85` — expressions.js: lines 401–589 of 589 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/sources/main.50407a1f/src/helpers/expressions/expressions.js)
  - `ev_3237d4846954553eddb5c6e4b0e3674732b8988b100573e181d69b15281ad3bb` — main.50407a1f.js: lines 101431–101480 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)

### bm:image:process receiver: listener (pretty L3517) parses ev.data, coerces AE2014 string values (should_compress/should_encode_images 'false' -> false, compression_rate -> Number), dispatches RENDER_PROCESS_IMAGE; saga processImage (L107588) calls ImageProcessorHelper.processImage(action.data) then CompositionsProvider.imageProcessed(response, data), which evalScripts $.__bodymovin.bm_audioSourceHelper.assetProcessed(<isJpg>,<base64|null>) if data.assetType==='audio' else $.__bodymovin.bm_sourceHelper.imageProcessed(<ext==='jpg'>,<base64 string|null>). Panel-side processImage: neither should_encode_images nor should_compress -> {encoded:false}; compress via POST http://localhost:<port>/processImage/ {path(encoded,\ -> /),compression}; error -> original png; should_encode_images -> POST /encode/ -> base64 with data:image/png|jpeg or data:audio/mp3 prefix, returns {encoded_data,encoded:true,extension}; else {new_path,encoded:false,extension}.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_d1c2f54a8f377b3a63f0d51a062423fd1d6dfb78af54b317248f609dbc25a412` — main.50407a1f.js: lines 3506–3555 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)
  - `ev_65440f43fb25601ae8d9a007b525417f932e4411893576ebdedf8a114ee0922a` — main.50407a1f.js: lines 107581–107670 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)
  - `ev_5b7a9f06445eddbad2ba7c06b5c905460ef9303cad2aff8ec82ebd7189185849` — main.50407a1f.js: lines 4011–4070 of 261355 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/pretty/main.50407a1f.js)
  - `ev_f27cd9a16b46b1f13b875a94f4e8372a9962c2e9642fa513d411afe1f628615b` — ImageProcessorHelper.js: lines 1–128 of 128 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/sources/main.50407a1f/src/helpers/ImageProcessorHelper.js)

### Node server (server/main.js, express on port const 24801; all requests need a 'bodymovin-id' header else 403, value unchecked): POST /processImage/ {path,compression} requires both truthy; PNG alpha check with pngjs (any pixel alpha!==255 => transparent); transparent -> imagemin-pngquant quality [0,compression] ; opaque -> png-to-jpeg quality round(compression*100) via imagemin into same folder, and the original .png is renamed to .jpg (fs.renameSync) before response; success -> {status,path:processedImages[0].destinationPath, extension: 'png'|'jpg'}; else status:'error'. POST /encode {path} reads file -> {status:'success',data:base64}; /getType (file-type), /fileFromPath, /createBanner, /convertToFlare (lottie_to_flare), /splitAnimation (animationSegmenter), /ping. Note: panel calls /processImage/ and /encode/ (trailing slash on first only as written in panel code).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_dda7c4d8c2a5f31deddb214167c018108256c0af3da4a20035ae7320095c23b5` — main.js: lines 1–400 of 454 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/server/main.js)
  - `ev_f27cd9a16b46b1f13b875a94f4e8372a9962c2e9642fa513d411afe1f628615b` — ImageProcessorHelper.js: lines 1–128 of 128 (UTF-8). (path=/private/var/folders/c2/dmv_gdrs3jzcjpbgsv8t2k4c0000gn/T/opencode/bm_main_restore2_b/sources/main.50407a1f/src/helpers/ImageProcessorHelper.js)

### keyframeHelper.jsx (jsx/utils, 490 lines) details: exportKeys(prop,frRate,stretch,keyframeValues): numKeys<=1 -> static value (SHAPE temporarily clears the expression); per segment j: key times via keyTime; interpolation 'hold' if keyOutInterpolationType HOLD -> {t,s,h:1}; 'linear' if out&in LINEAR (bezier y := x); spatial props: curve length by 200-sample cubic, averageSpeed=length/duration (duration=(key.time-lastKey.time)/stretch), infOut/infIn = min(100*len/(speed*duration), influence), to/ti = keyOut/InSpatialTangent rounded 3; SHAPE/NO_VALUE: averageSpeed=1, inf=min(100/speed,influence); 1D/2D/3D/COLOR per-dimension arrays: x_in=1-infl/100, x_out=infl/100, y_in=1-(speed_in*infl/100*duration)/yNormal, y_out=(speed_out*infl/100*duration)/yNormal with yNormal=(v1-v0) (x255 for COLOR; |yNormal|<1e-7 -> 1); spatial/shape y = 1-(speedIn/avgSpeed)*(infIn/100) / (speedOut/avgSpeed)*(infOut/100); all i/o rounded 3 decimals; s = keyValue(j) rounded, e only if settings.shouldExportOldFormat (else last keyframe {t,s}); t = round(time*frameRate,3); last/hold marks h:1. searchRovingKeyframes selects roving keys and runs app.executeCommand(3153) (Rove Across Time) inside an undo group, restoreRovingKeyframes ends group and executeCommand(16) Undo. trimKeyframes drops keyframes outside renderHelper.getCurrentRange when shouldTrimData. exportKeyframes: essential properties (sid slot id or merged props), bakeExpressions (bm_keyframeBakerHelper) if shouldBakeExpression, else a=(numKeys<=1?0:1), k, ix=propertyIndex unless shouldIgnoreExpressionProperties, then checkExpression(prop, returnOb).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_3c04ac53c48ccbace6111985c936aaf4db1dd3f7fcd0fd043eaaacf4a79cd79a` — keyframeHelper.jsx: lines 2–251 of 490 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/keyframeHelper.jsx)
  - `ev_e685c6bfa7f981bc31b9dcc62598ecb71a5243dd2ea18842d4f7dfcd0eb6b479` — keyframeHelper.jsx: lines 252–490 of 490 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/keyframeHelper.jsx)

### Export formats are fanned out in jsx/exporters: standard (json+images, optional segmentation), standalone (JS with lottie data templated into __[ANIMATIONDATA]__), demo (HTML with __[[ANIMATIONDATA]]__/__[[RENDERER]]__ html if ddd else svg/background), banner (index.html template + lottie player + optional zip). All except segmentation/zip/avd/smil/rive are pure ExtendScript string templating on the main raw JSON; exporterHelpers copies non-main raw files to <dest>/images.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_94e839d91490f1b9c8c7a6155ee5b499717b97b3f6c51c74fe70bd4cd982cbad` — exporterHelpers.jsx: lines 1–97 of 97 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/exporterHelpers.jsx)
  - `ev_fd8e2f2cd78999a1cbaeee39bf04861e210b42ba3528ca94352619bf4c9c47b8` — standaloneExporter.jsx: lines 1–50 of 50 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/standaloneExporter.jsx)
  - `ev_525ae5cce353756d11c0e9888afc94fa8e8f321fba41e3b70662e030ae507279` — demoExporter.jsx: lines 1–59 of 59 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/demoExporter.jsx)
  - `ev_049128ae9f5014c77ebc2542a1967264451c5df5b7a6d82f9dc2a2364d3d7bee` — bannerExporter.jsx: lines 1–245 of 245 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/bannerExporter.jsx)

### avd, smil and rive exporters contain no conversion logic: they send panel events bm:create:avd (json->xml), bm:create:smil (json->svg) and bm:create:rive (temp folder -> .flr2d via server /convertToFlare, lottie_to_flare bundle) that are handled in Node; Lottie JSON is the single intermediate format. For Animate, these are out of the minimal scope (derive from Lottie JSON).

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_a29373551665242d156ed778baad99b4d41009e2045f0a310e7f3d902ca7086f` — avdExporter.jsx: lines 1–49 of 49 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/avdExporter.jsx)
  - `ev_c54fe377d05f21014aa75580f4f182a764261920a2618b2cc18c40fb004288a2` — smilExporter.jsx: lines 1–49 of 49 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/smilExporter.jsx)
  - `ev_e748f2865b788db5c764ace47d2d1772748f4265da65e0884920c2ef14a9e7d8` — riveExporter.jsx: lines 1–76 of 76 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/riveExporter.jsx)

### Segmented standard export: standardExporter sends bm:split:animation {time}; server/animationSegmenter.js split(data,time) keeps layers with ip < segmentLength*fr in main, moves layers into windows by in-point only, replaces them with {id, ty:99} placeholders, copies needed precomp assets into each segment and sets data.segments=[{time}]. Output <name>_<i>.json; requires lazy-loading-capable lottie-web. Optional for Animate. Commented-out bm:create:slots path exists.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_8ea0e3417ce60f465d4f478657dc1885f0faee0ad2bfddd359e6293e18e3662c` — standardExporter.jsx: lines 1–144 of 144 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/standardExporter.jsx)
  - `ev_df8b72e1e41360cd5f7aed246090cbac662230a62104002b857b0d3fcbdea969` — animationSegmenter.js: lines 1–169 of 169 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/server/animationSegmenter.js)

### Banner exporter: __CONTENT_WIDTH__/__CONTENT_HEIGHT__, __LOTTIE_RENDERER__, __CLICK_TAG__, __LOTTIE_SOURCE__ (local copy from assets/player, cdnjs, or user file as lottie.js), __DATA_LOAD__ (inline animationData or path), __LOOP__ (true/false/count); optional zip through bm:zip:banner.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_049128ae9f5014c77ebc2542a1967264451c5df5b7a6d82f9dc2a2364d3d7bee` — bannerExporter.jsx: lines 1–245 of 245 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/exporters/bannerExporter.jsx)

### Light layers (ty 14) are unsupported on all renderers (BROWSER, IOS, ANDROID, SKOTTIE): lightLayerReport only emits an ERROR. jsx/reports/* is a per-renderer compatibility/warning matrix (unread beyond light layer); not needed for functional reproduction.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_8bd7a7aea869fc2f6124c53a72b1e696bbb91acb0881efd3bad6b57c5bb3d7ea` — lightLayerReport.jsx: lines 1–56 of 56 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/reports/layers/lightLayerReport.jsx)

### variableDeclarationHelper.searchUndeclaredVariables parses expression text with esprima, finds assigned-but-undeclared identifiers (ignoring 'value') per body and prepends 'var ...;' to each body (highest offset first) so loose AE expressions run in strict player. Known bugs: duplicate check uses declared.length, ReturnStatement branch references undefined p.

- **Confidence:** Seen it (observed)
- **Evidence:**
  - `ev_eddddd99127e7d29570216fe7ecfcfb9f8d2eb507a46c7738262cecc5d7c9ba4` — variableDeclarationHelper.jsx: lines 1–304 of 304 (UTF-8). (path=/Library/Application Support/Adobe/CEP/extensions/bodymovin/jsx/utils/expressions/variableDeclarationHelper.jsx)

## Open questions

_None outstanding._

## How this was done

- **Mode:** Deep (the original's code and files could be read)
- **Engines:** builtin
- **Limitations:**
  - Disk images (DMG), installers (PKG/MSI) and compressed tarballs are listed as single files, not opened.
  - Only rewrites that provably keep meaning are applied; local variable names stay minified.
  - Rollup/Vite production chunks merge modules into one scope; they are pretty-printed but not split.
  - The file is read as text as it is stored: nothing is run, rendered or formatted, and text a program builds or downloads while it runs isn't here.

## Handoff

Turn: user asked how to use findings (fnd_1-42) in an MCP built in another folder. Answered: export via core_report_write(markdown, absolute path, include_evidence=false) for spec doc; core_evidence_export for JSON bundle; port fnd_4-11,14-16,21-22 (Lottie JSON schema) as the portable core; AE-API-side parts (ExtendScript, .aep E4X gradient, render queue) are not portable to Animate. Awaiting destination folder path from user. No exports done yet. Traps: don't call core_investigation_show unnecessarily (huge); Animate support unverified (fnd_1).

