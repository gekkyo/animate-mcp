# Animate の入れ子 alpha とフィルタ（ぼかし等）の Lottie 調査

調査日: 2026-11-29。一次資料（Lottie spec 1.0.1、lottie-web 5.13.0、lottie-ios、lottie-android、rlottie、ThorVG のソース、Adobe JSFL リファレンス）と、本リポジトリの `docs/`・`server/` の調査。新規の実 Animate プローブや新規レンダリング比較は行っていない。断らない限りプレイヤー側の記述はソース読解であり、実機の画素一致の証拠ではない。`unverified:` は実機・実レンダリングで確かめていない辺を指す。

プレイヤー実装のパス表記は次のリポジトリ内パスを指す: `player/js/...` と `build/player/lottie.js` は lottie-web v5.13.0、`Sources/...` は lottie-ios、`parser/...`・`model/...`・`animation/...`・`manager/...` は lottie-android の `lottie/src/main/java/com/airbnb/lottie/` 配下、`src/lottie/...` は rlottie、`src/modules/lottie/...` は ThorVG。

## 1. 入れ子 precomp をまたぐ alpha

### Lottie の表現

- Lottie に「グループ alpha」専用のノードはない。可視レイヤはすべて `ks`（Transform）を持ち、その `o` がレイヤ自身の不透明度（0–100 のスカラー）になる（[Lottie spec: Transform](https://lottie.github.io/lottie-spec/latest/specs/helpers/)、[Lottie spec: Visual Layer](https://lottie.github.io/lottie-spec/latest/specs/layers/)）。
- 入れ子はプリコンポジション資産を参照する `ty: 0` レイヤで表す。precomp レイヤ自身も `ks.o` を持ち、`w`/`h` のクリップ矩形と `sr`/`st`/`tm` を持つ（[Lottie spec: Precomposition Layer](https://lottie.github.io/lottie-spec/latest/specs/layers/)）。
- したがって入れ子 alpha の実体は「precomp レイヤの `ks.o`」と「その中身の各レイヤの `ks.o`」の合成になる。合成則そのものは spec に書かれていない（spec は Transform の適用順だけを定義する）。プレイヤーごとの差はここに出る。
- `parent`（レイヤ親子）は CTM の合成だけで、親レイヤの `ks.o` は子レイヤに継承されない（[Lottie spec: Parenting](https://lottie.github.io/lottie-spec/latest/specs/layers/)、lottie-web も `localOpacity` に自分の `mProp.o` しか入れない: `player/js/elements/svgElements/SVGBaseElement.js:59,78`）。alpha が伝播するのは precomp の入れ子だけ。

### プレイヤーごとの合成

| プレイヤー | 入れ子 alpha の合成 | 根拠 | 制約・差 |
| --- | --- | --- | --- |
| lottie-web 5.13.0 SVG | precomp のラッパ `<g>` に `opacity` を付け、DOM のグループ合成で乗算される | `player/js/elements/svgElements/SVGBaseElement.js:59,78`; 本リポジトリの計測（50/50/50 の連鎖が 31/255）: `docs/lottie-diagnostics.md:40` | 正しいグループ alpha。ただしグループ opacity はオフスクリーン合成を誘発しうる（性能） |
| lottie-web 5.13.0 Canvas | 親の値を子が置き換える（乗算しない） | `player/js/elements/canvasElements/CVContextData.js:187-194`（`globalAlpha = op`、積 `currentOpacity` を代入していない）; 実測: `docs/lottie-diagnostics.md:38` | プレイヤーのバグ。ネストした alpha は Canvas では非対応として扱う |
| lottie-ios 4.x | レイヤの opacity を `contentsLayer` に適用し、子レイヤはその sublayer になるためグループとして乗算 | `Sources/Private/CoreAnimation/Layers/BaseCompositionLayer.swift:66`、`.../PreCompLayer.swift`（子は `contentsLayer` 配下）; Core Animation の opacity はレイヤとサブレイヤの合成結果に掛かる（[CALayer.opacity](https://developer.apple.com/documentation/quartzcore/calayer/opacity)） | `unverified:` 入れ子 alpha の画素一致（iOS 実機の比較は未実施）。重なりを持つ半透明 precomp のグループ合成は仕様上正しい |
| lottie-android | `parentAlpha * own opacity` を子へ渡す。precomp のオフスクリーン合成は既定で無効 | `model/layer/BaseLayer.java:264`、`model/layer/CompositionLayer.java:120-123`、`LottieDrawable.java:162,575`（`isApplyingOpacityToLayersEnabled` のフィールド既定 false） | 値は乗算されるが、半透明 precomp 内で子が重なると子ごとに alpha が掛かり、Animate のグループ alpha と一致しない（`setApplyingOpacityToLayersEnabled(true)` でグループ合成） |
| rlottie | `parentAlpha * opacity` を子へ渡す。precomp が complex content のときだけグループ alpha | `src/lottie/lottieitem.cpp:440`、`src/lottie/lottieitem.cpp:715-717`（`if (complexContent()) alpha = 1;`） | 同上の重なり差。rlottie は deprecated/アーカイブ済み（`README.md` の警告、HEAD `ea06d2f`） |
| dotLottie 0.83.2 (WASM, ThorVG) | グループ合成で乗算 | 本リポジトリの 29 比較がすべて一致: `docs/lottie-diagnostics.md:38` | `unverified:` ThorVG 内部の合成実装（リポジトリの計測は一致している） |

補足する制約:

- 積の量子化: 8 bit への丸めで 50×50×50 は 31/255 になる（`docs/lottie-diagnostics.md:40` の実測）。プレイヤー間で ±1 は出る。
- `ks.o: 0` はレイヤ非描画。rlottie は `vIsZero(alpha)` で早期 return する（`src/lottie/lottieitem.cpp:440-442`）。
- マスク・マットとの順序は「マスクで coverage を作り、その結果にレイヤ alpha を掛ける」で、precomp alpha は中身のマスク結果にも掛かる。マスク付き内容の alpha は本リポジトリでは未対応（後述）。
- alpha は色効果の一種として扱われるが、Lottie の `ef`（フィルタ）とは別系統で、フィルタの不透明度とは合成されない。

### 本リポジトリの現在の扱い

- 入れ子インスタンスの alpha は precomp 行の `ks.o` として書く。静的フレームは静的値、対応する Classic/Motion の alpha スパンは保持キーまたは Bézier キー（`server/src/tools/lottie/convert.ts:725,736,756`、`docs/lottie-diagnostics.md:40`）。実レンダリング比較は SVG と dotLottie であり、Canvas の非乗算はプレイヤー側の制約として記録済み（`docs/lottie-diagnostics.md:38`）。
- flatten されたインスタンス（行列不正・色効果・行を持てないスパン等）では、祖先 alpha の積を各 shape の alpha に配る（`server/jsfl/lottie/extraction.jsfl:48-54`（`ownAlpha` と `effectiveAlpha`）、同 `:202`、同 `:470-476`（レイヤ opacity 行））。**この経路はグループ alpha ではなく子ごとの alpha** なので、flatten された半透明シンボルの子が重なると Animate より濃くなる（Animate はインスタンス単位のグループ alpha）。これは未文書化の品質差であり、入れ子 alpha の対応を広げる際に「flatten を減らす」ことが品質上の優先になる。
- マスク付き内容の alpha は `mask` 診断でそのペアごと省略（`docs/lottie-diagnostics.md:26` の `mask` 行に「a masked content with an alpha effect」と明記）。
- `colorMode` が `alpha` 以外（brightness/tint/advanced）は `color-effect` でサブツリーごと省略（`docs/lottie-diagnostics.md:21`）。Animate の alpha は `colorAlphaPercent` のみ対応。
- 実機の注意: プローブでインスタンス alpha を書くには `setInstanceAlpha` を使う。`colorMode`/`colorAlphaPercent` の直接書きは `advanced` に読み戻る（`docs/animate-quirks.md:194`）。

残る穴（優先度は §3）:

- flatten 経路のグループ alpha 差（入れ子の重なり）。
- マスク付き内容の alpha。
- iOS / rlottie / lottie-web Canvas の入れ子 alpha は未検証またはプレイヤー制約。iOS はソース上グループ合成だが実機比較なし。

## 2. ぼかし・グロー・ドロップシャドウ

### Lottie の表現と対応状況

- 公開 spec 1.0.1 にエフェクトは**存在しない**。`lottie.schema.json` に `ef` も `effects` も無い（[Lottie spec schema](https://lottie.github.io/lottie-spec/latest/specs/schema/) の生スキーマを検索）。レイヤスタイル `sy` も spec には無い。
- 実務上の相互運用は bodymovin 由来の `ef`（コミュニティ schema）で行われている。型コードは 25 = Drop Shadow、29 = Gaussian Blur、20 = Tint、21 = Fill、22 = Stroke、23 = Tritone、24 = Pro Levels、28 = Set Matte3、35 = Transform（[lottie-docs: effects](https://lottiefiles.github.io/lottie-docs/effects/)、[Gaussian Blur schema](https://github.com/LottieFiles/lottie-docs/blob/main/schema/effects/gaussian-blur-effect.json)、[Drop Shadow schema](https://github.com/LottieFiles/lottie-docs/blob/main/schema/effects/drop-shadow-effect.json)、本リポジトリの bodymovin 解析: `docs/bodymovin-spec.md:188`）。
- `ef` は**レイヤ単位**であり、レイヤ内の 1 要素だけに掛ける表現はない。`sy`（レイヤスタイル）は bodymovin が書き得るが、lottie-web 5.13.0 は `sy` を描画しない（ソースにレイヤスタイルの処理が無い。`data.sy` はポリストーの `sy` のみ: `build/player/lottie.js:3741`）。lottie-ios だけは `sy` の drop shadow も読む（`Sources/Private/CoreAnimation/Layers/BaseCompositionLayer.swift:77-79`）。

#### Gaussian Blur（`ty: 29`）

| プレイヤー | 対応 | 根拠 | 備考 |
| --- | --- | --- | --- |
| lottie-web 5.13.0 SVG | あり | 登録: `build/player/lottie.js:17050-17057`; 実装: `player/js/elements/svgElements/effects/SVGGaussianBlurEffect.js` | `feGaussianBlur`。sigma = 値 × 0.3（`:20`）、方向 1=両軸/2=水平/3=垂直（`:27-33`）、wrap（`:39`）。フィルタ領域は bbox の 300%（`:7-8`） |
| lottie-web 5.13.0 Canvas | なし（transform 効果のみ登録） | `build/player/lottie.js:17059` | Canvas では無警告で無視される |
| lottie-ios | なし | `Sources/Private/Model/LayerEffects/LayerEffect.swift:7-8`（dropShadow のみ、他は unknown） | `ef` は読むが blur 型は捨てる |
| lottie-android | 部分対応 | `parser/LayerParser.java:217-221`（ty 29）、`animation/content/FillContent.java:53,114`、`.../BaseStrokeContent.java:105,184` | `BlurMaskFilter(radius/2)` を **fill/stroke の描画時**に適用。方向・wrap は無視。画像・precomp・text には掛からない。ShapeLayer は単一子 precomp から blur を継承する |
| rlottie | なし | モデルに effect 型が無く、レイヤ描画は opacity のみ（`src/lottie/lottiemodel.h`、`src/lottie/lottieitem.cpp:440`） | deprecated |
| dotLottie 0.83.2 (ThorVG) | あり | `src/modules/lottie/tvgLottieParser.cpp:59-68,1442-1450`、`src/modules/lottie/tvgLottieBuilder.cpp:1537-1539` | sigma = 値 × 0.3（`:1497`）。Scene 効果として適用 |

#### Drop Shadow（`ty: 25`）

| プレイヤー | 対応 | 根拠 | 備考 |
| --- | --- | --- | --- |
| lottie-web 5.13.0 SVG | あり | `player/js/elements/svgElements/effects/SVGDropShadowEffect.js` | `feGaussianBlur` + offset + flood + composite。blur 値は /4（`:63`）、opacity は /255（`:70`）。フィルタ領域は `renderConfig.filterSize` 依存 |
| lottie-web Canvas | なし | `build/player/lottie.js:17059` | 無視 |
| lottie-ios | あり | `LayerEffect.swift:7-8`、`Sources/Private/MainThread/NodeRenderSystem/Nodes/LayerEffectNodes/DropShadowNode.swift`、`BaseCompositionLayer.swift:77-79` | `ef` の ty 25 と `sy` の両方を読む。Core Animation の shadow として適用 |
| lottie-android | あり | `parser/LayerParser.java:219`、`parser/DropShadowEffect.java`、`animation/keyframe/DropShadowKeyframeAnimation.java` | shadow は常に描画。レイヤ単位か shape 単位かは `isApplyingShadowToLayersEnabled` が決める（`CompositionLayer.java:120-129`、`LottieDrawable.java:580-596`） |
| rlottie | なし | 同上 | — |
| dotLottie/ThorVG | あり | `tvgLottieBuilder.cpp:1534` | `SceneEffect::DropShadow` |

#### Glow / Bevel / Gradient Glow / Gradient Bevel / Adjust Color

- Lottie の `ef` 型に glow・bevel・gradient 系・adjust color は無い（上記 lottie-docs の型一覧）。どのプレイヤーもネイティブには描かない。
- したがって Animate の `glowFilter`、`bevelFilter`、`gradientGlowFilter`、`gradientBevelFilter`、`adjustColorFilter` は「直接表現不能」である。
- 例外は近似的な代替で、たとえば glow を drop shadow（distance 0）で近似する案はあるが、inner glow・knockout・strength の扱いが異なり、`unverified:` 画素一致は未確認。研究上は「近似であって対応ではない」と扱う。

#### 共通の制約

- エフェクト非対応プレイヤーは**無警告で無視**する（lottie-web、rlottie、Canvas）。lottie-android は `ef` を持つレイヤに composition warning を積む（ty 25/29 を解釈した場合も含む: `parser/LayerParser.java:236-238`）。「ぼかしが消える」ことは出力からは分からないため、対応不能の明示は exporter 側の診断でしか担保できない。
- blur の半径解釈はプレイヤーで異なる: lottie-web/ThorVG は ×0.3、lottie-web の drop shadow は /4、lottie-android は BlurMaskFilter に /2。`unverified:` Animate の blurFilter（Flash 系の blurX/blurY）と AE Gaussian Blur（`ef` ty 29）が同じ見た目になるか、およびプレイヤー間の画素一致。
- `ef` の値はキーフレーム化できる（lottie-web は `_mdf` で毎フレーム更新: `SVGGaussianBlurEffect.js:21-41`）。アニメーションするぼかしでも JSON は小さい。
- レイヤスタイル `sy` は spec 外で lottie-web が描かないため、drop shadow は `ef` ty 25 を第一候補にする（対応プレイヤーが最も広い）。

### Animate 側から何を読めるか（JSFL）

- フィルタは `symbolInstance.filters`、`text.filters`、`compiledClipInstance.filters` で読める。配列を取得し、要素のプロパティを変えてから配列を代入し直す（[symbolInstance.filters](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/SymbolInstance_object/symbolInstan18.md)）。
- `filter.name` は `adjustColorFilter` / `bevelFilter` / `blurFilter` / `dropShadowFilter` / `glowFilter` / `gradientBevelFilter` / `gradientGlowFilter` の 7 種（[filter.name](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Filter_object/filter13.md)）。
- プロパティ: `blurX`/`blurY`（0–255 px、[filter.blurX](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Filter_object/filter1.md)）、`quality`（"low"/"medium"/"high"、[filter.quality](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Filter_object/filter14.md)）、`color`/`alpha`、`distance`、`angle`、`strength`（0–25,500%、[filter.strength](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Filter_object/filter17.md)）、`inner`、`knockout`、`hideObject`（[filter summary](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Filter_object/filter_summary.md)）。
- フレームごとの値は `layer.getFiltersAtFrame(frameIndex)` / `layer.setFiltersAtFrame(frameIndex, filterArray)` で読める（Animate 2020+、[layer.getFiltersAtFrame](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Layer_object/layer15.md)、[layer.setFiltersAtFrame](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Layer_object/layer18.md)）。本リポジトリの `edit_tween` は `blur`/`glow`/`dropShadow` をキーフレームプロパティとして書き込める（`TOOLS.md:130,132`）ので、フィルタ値がフレームごとに変わる入力はあり得る。トゥイーン中間の値を読むには `element.filters` ではなくこの per-frame API が必要になる可能性が高い（`unverified:` 中間フレームでの読み戻し）。
- 本リポジトリは `element.filters` を `inspect_timeline` / `edit_elements` 用に読む（`server/jsfl/shared/element-read.jsfl:2-9,83`）が、**Lottie 抽出は filters を読まず、診断も出さない**（`server/jsfl/lottie/extraction.jsfl` に filters の参照が無い）。現状は「フィルタが黙って消える」。
- `document.exportPNG(fileURI, bCurrentPNGSettings, bCurrentFrame)` で現在フレームを PNG にできる（[document.exportPNG](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Document_object/docume64.md)）。透過 PNG を出すので、ビットマップ fallback の素材に使える。本リポジトリにも `server/jsfl/output/capture-frame.jsfl:81` の利用例がある。

### ビットマップ埋め込み fallback

Lottie の画像資産は `assets[]` の image で、`w`/`h`/`p`/`u`/`e` を持つ。`e: 1` のとき `p` は data URL（[Lottie spec schema: Image](https://lottie.github.io/lottie-spec/latest/specs/schema/)）。data URI は主要プレイヤーすべてが読める:

- lottie-web: `img.src`/`href` にパスをそのまま渡す（`player/js/utils/imagePreloader.js:76,98`）のでブラウザが data URI を解決する。
- lottie-ios: `data:...;base64,` を自前でデコード（`Sources/Private/Model/Assets/ImageAsset.swift:103-108,181`）。
- lottie-android: `data:` 接頭辞を検出して base64 デコード（`manager/ImageAssetManager.java:100-106`、`LottieCompositionFactory.java:734-740`）。
- rlottie: `data:image/png;base64,` をデコード（`src/lottie/lottieparser.cpp:1017-1019`）。
- ThorVG/dotLottie: `data:image/` を処理（`src/modules/lottie/tvgLottieParser.cpp:994,1033`）。

サイズと品質:

- 生データは `w × h × 4` バイト。例: 400×200 なら 320 KB、PNG 圧縮後は内容依存で数十 KB 程度、data URI はさらに 4/3 倍（base64）。JSON の `ef` 1 個（数十〜数百 B）とは桁が違う。数値は概算であり、実測ではない。
- ぼかしは低周波なので PNG 圧縮が効きやすい。一方、アニメーションするぼかしを毎フレーム焼くと `フレーム数 × 画像` になる。フィルタ値が変わらない区間は 1 枚を共有し、変わるキーだけ差し替えるのが最小。
- 切り出しは「フィルタ後の bbox + ぼかし/シャドウのにじみ余白」。Animate のぼかしはオブジェクト自身に掛かり背景をサンプルしないので、オブジェクト単体を透過 PNG にすれば見た目は自己完結する。ドロップシャドウ/グローは bbox 外に広がるため余白が必須。
- 品質は書き出し解像度に固定される。拡大・回転・高 DPR ではぼけ方が変わる（拡大で甘くなる／縮小でシャープになる）。シャドウやグローは許容しやすいが、くっきりした輪郭と同居する場合は差が出る。`unverified:` 実 Animate との画素比較。
- ライセンス: 自分の描画結果を PNG として埋め込むことに追加のライセンス義務は生じない。デコードは各プレイヤー/OS が行い、JSON に新たなコード依存を持ち込まない。本リポジトリは PNG 読み取りに pngjs（MIT、`package.json`）を既に使う。WebP/JPEG を使う場合のコーデックはプラットフォーム依存で、lottie-ios の対応は `UIImage` 任せ（`unverified:` 古い iOS での WebP）。法務レビューはしていない。
- 現状の実装ギャップ: 本リポジトリはビットマップインスタンス自体が未対応で `image` 診断になる（`docs/lottie-diagnostics.md:32`）。fallback を実装するには、まず image 資産の書き出し（assets + `ty: 2` レイヤ）が必要で、これは `BACKLOG.md` の「embed image assets」と同じ作業。フィルタ fallback だけを独立に足すことはできない。

### Animate フィルタ → Lottie の対応案

| Animate | Lottie `ef` | 条件 | 落ちる情報 |
| --- | --- | --- | --- |
| `blurFilter` | `ty: 29` | `blurX === blurY` なら両軸、片方だけなら direction 2/3 | 両軸とも 0 でない非等方 blur、quality、"Gaussian" でない Flash blur との見た目差（`unverified:`） |
| `dropShadowFilter` | `ty: 25` | 単一 blur 値（`blurX === blurY`）のとき | inner、knockout、hideObject、quality、strength の一部（opacity に畳める場合あり） |
| `glowFilter` | なし（drop shadow distance 0 の近似のみ） | — | inner、knockout、strength、両側グロー |
| `bevelFilter` / `gradientGlowFilter` / `gradientBevelFilter` | なし | — | 全部 |
| `adjustColorFilter` | なし | — | 全部（brightness/contrast/saturation/hue） |

`ef` はレイヤ単位なので、「同じ Animate レイヤの複数要素のうち 1 つだけフィルタ」はレイヤに分離できない限り表現できない。Animate のフィルタはシンボル/テキスト単位で付くのが通常なので、多くの場合はインスタンス = 1 レイヤで収まるが、`unverified:` 生シェイプへのフィルタ付与とレイヤ分離の実機確認。

## 3. 推奨（品質・サイズ・工数の順）

前提: 「対応不能は明示」を最優先にし、次に小さい変更で品質が上がる順に置く。プレイヤー範囲を Web（lottie-web SVG + dotLottie）に置くか iOS まで含むかで、ぼかしの第一手段が変わる。

1. **P0: 無言の欠落を止める（小工数・高価値）**
   - Lottie 抽出で `filters` を読み、未対応なら `filter` 診断（理由: `glow` / `bevel` / `gradient` / `adjust-color` / `inner-shadow` / `non-uniform-blur` / `strength` など）を出す。`color-effect` と同じ粒度。現状はフィルタが黙って消える。
   - `filter` の診断行を `docs/lottie-diagnostics.md` と `TOOLS.md` に追加し、推測ラベルではなく「対応不能の明示」として扱う。

2. **P0: 入れ子 alpha の品質を守る（小〜中工数）**
   - 既存の precomp 行 + `ks.o` を維持し、flatten に落ちるケースを減らす。flatten は祖先 alpha を各 shape に配るため、半透明シンボル内の重なりで Animate より濃くなる（§1）。インスタンス行を優先するほど品質が上がる。
   - マスク付き内容の alpha は現状 `mask` でペアごと省略。対応するなら「マスク + alpha」を 1 つの precomp 行に閉じ込める設計が要る（中工数）。少なくとも診断理由は現状のまま明確。

3. **P1: ネイティブ `ef` で drop shadow を出す（小工数・高品質・小サイズ）**
   - ty 25 は lottie-web SVG / lottie-ios / lottie-android / dotLottie の 4 実装が描く（rlottie と lottie-web Canvas を除く）。JSON は小さく、アニメーションもキーで持てる。
   - `blurX === blurY` のときだけ出し、それ以外は `filter/non-uniform-blur`。inner/knockout/hideObject は `filter/<reason>`。
   - `sy` は使わない（spec 外、lottie-web が無視）。

4. **P1: ネイティブ `ef` で blur を出す（小工数）— ただし対象プレイヤー次第**
   - Web（lottie-web SVG + dotLottie）と Android（fill/stroke 限定）では有効。iOS・rlottie・lottie-web Canvas では**ぼかしが消える**。
   - 「iOS を含む配布」が要件なら native blur は不可で、bitmap fallback が必要。ここは対象プレイヤーの宣言で決める。品質は native が最良、サイズも最小。
   - `blurX`/`blurY` が両方非 0 で不一致なら `filter/non-uniform-blur`。

5. **P2: ビットマップ fallback（中〜大工数・最高互換）**
   - 前提として image 資産の書き出し（`ty: 2`、`assets` の data URI）を先に実装する（現状 `image` 診断）。`document.exportPNG`（現在フレーム）または既存の published capture 経路で、フィルタ後のオブジェクトだけを透過 PNG にする。
   - 対象は「ネイティブ表現が無いもの」に限定する: glow、bevel、gradient glow/bevel、adjust color、非等方 blur、inner shadow、knockout、hideObject。drop shadow と等方 blur は native を優先。
   - サイズ制御: フィルタ後 bbox + にじみ余白で切り、フィルタ値が一定の区間は 1 枚を共有、data URI の 4/3 倍を見積もり、上限超過は `filter/bitmap-too-large` で診断。アニメーションするフィルタは既定で先頭キーの静止画 + 診断、または明示オプション時のみ全キー。
   - 品質は書き出し解像度依存。拡大再生が多い用途では解像度を上げるか native を選ぶ。`unverified:` Animate 実機との画素一致、各プレイヤーでの拡大時の見え方。

6. **P3: 近似は対応と呼ばない**
   - glow を drop shadow distance 0 で近似する案は、inner glow・knockout・strength を落とすので、既定では `filter/glow-approximated` のような明示付きの opt-in にする。`unverified:` 見た目。
   - adjust color は Lottie の tint/tritone/pro levels では等価にならないため、bitmap か診断。

### 「対応不能」として明示する対象（診断案）

- フィルタ自体: `glowFilter`、`bevelFilter`、`gradientGlowFilter`、`gradientBevelFilter`、`adjustColorFilter`。
- パラメータ: `inner`、`knockout`、`hideObject`、`strength`（opacity に畳めない場合）、`quality`（見た目のみ、無視してよいなら診断不要）、`blurX ≠ blurY`（両方非 0）。
- 構造: 1 レイヤ内の一部要素だけのフィルタ、マスク付き内容のフィルタ、フィルタ付きマスク、アニメーションするフィルタで bitmap を選ばない場合。
- プレイヤー差は診断ではなくドキュメントで明示する（同一 JSON が iOS でぼかしだけ消える、など）。エクスポート時にプレイヤーが分からない以上、`ef` を出したこと自体を「対応」と表示しない。

### 未検証（この調査で閉じていないもの）

- `unverified:` Animate の blurFilter と Lottie `ef` ty 29 の見た目一致（特に blurX ≠ blurY、quality の影響）。
- `unverified:` Animate の dropShadowFilter と ty 25 の一致（strength、blur の /4 スケール、フィルタ領域）。
- `unverified:` iOS 実機での入れ子 alpha（グループ合成）と drop shadow の画素一致。
- `unverified:` dotLottie 0.83.2 の WASM ビルドが ThorVG の blur/drop shadow を有効にしているか（ThorVG ソースには実装がある）。
- `unverified:` 生シェイプへのフィルタ付与と、レイヤ分離の可否。
- `unverified:` bitmap fallback のサイズ・画質（実 Animate のフィルタ付きオブジェクトでの PNG サイズ、拡大時の差）。
