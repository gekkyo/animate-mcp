# Animate グラデーションと Lottie の調査

調査日: 2026-11-25。仕様と既存コードの調査であり、変換後の見た目や Animate 実機の新たな検証結果ではない。

## 現状

- `docs/BACKLOG.md` は塗り・stroke の対応を残課題としている。既存の radial を含む実機プローブは出力構造の確認であり、画素一致の証拠ではない。
- 調査当時、`server/jsfl/lottie/contours.jsfl` は非単色塗りを診断し、塗り自体は出力していなかった（現在の実装状況は末尾の追記を参照）。`extraction.jsfl` の wire format にグラデーションの色・位置・行列はない。
- `server/src/tools/lottie/protocol.ts`、`model.ts`、`convert.ts` は単色の塗りと stroke を扱う。対応には抽出、wire、parser、モデル、変換、symbol 経路とテストの確認が必要。

## Animate の情報

- [shape.contours](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Shape_object/shape1.md) と [contour.fill](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Contour_object/contour.md) から塗りにアクセスできる。[fill.style](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Fill_object/fill9.md) は `linearGradient` と `radialGradient` を列挙する。
- [colorArray](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Fill_object/fill3.md) は色、[posArray](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Fill_object/fill8.md) は 0–255 の位置、[matrix](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Fill_object/fill6.md) は配置・向き・拡大縮小を表す。
- [focalPoint](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Fill_object/fill4.md)、[overflow](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Fill_object/fill7.md) の `extend` / `repeat` / `reflect`、[linearRGB](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Fill_object/fill5.md) も考慮が必要。[Adobe のガイド](https://helpx.adobe.com/animate/using/strokes-fills-gradients.html)にもこれらの機能と最大15色のストップが記載される。
- UI では各ストップの alpha を編集できる（[Adobe Color Panel](https://helpx.adobe.com/animate/using/color.html)）。ただし `contour.fill` から各 alpha を取得する方法は資料から確定できなかった。実機で値を確認する。
- [stroke.shapeFill](https://github.com/AdobeDocs/developers-animatesdk-docs/blob/master/Stroke_object/stroke17.md) は stroke の塗りを `Fill` として扱う。実際の edge から gradient stroke 情報を取得できるかは未確認。
- `linearRGB` の JSAPI 説明には不整合があるため、名前だけで解釈を確定せず実機比較する。

## Lottie の表現と制約

- 公開仕様の [Gradient Fill](https://lottie.github.io/lottie-spec/latest/specs/shapes/#gradient-fill) `gf` と [Gradient Type](https://lottie.github.io/lottie-spec/latest/specs/constants/#gradient-type) は線形と放射状を定義する。放射状の焦点は `h` / `a` が候補だが、Animate の `focalPoint` との換算は未確認。gradient stroke には同仕様の `gs` がある。
- [Gradient 値](https://lottie.github.io/lottie-spec/latest/specs/values/#gradient) は色ストップと独立した不透明度ストップを持てる。Animate 側で alpha を取得できることは別途確認が必要。
- 公開仕様では範囲外は端の色で埋められる。プロジェクトの smoke で使う lottie-web 5.13.0 の [SVG gradient 実装](https://raw.githubusercontent.com/airbnb/lottie-web/v5.13.0/player/js/elements/helpers/shapes/SVGGradientFillStyleData.js) も `spreadMethod="pad"` を固定する。`repeat` / `reflect` をそのまま表現できるとは扱わず、有限範囲のストップ展開や bitmap fallback の適用可能性と品質・サイズを検証する。
- 公開仕様の gradient に補間色空間の指定は確認できなかった。Animate の Linear RGB は中間色が異なる可能性があり、近似または fallback の要否を比較する。
- [開発中仕様](https://lottie.github.io/lottie-spec/dev/specs/constants/#gradient-type)には conic もあるが、公開仕様の enum および Animate JSAPI の列挙にはない。上記 lottie-web 実装では `t=1` 以外は radial として扱われるため、conic を現在の対応と見なさない。

## 実装前に確かめること

1. 実機で線形・放射状それぞれの `contour.fill` の色、位置、alpha、行列、焦点、overflow、linearRGB の実値を読み戻す。gradient stroke は `edge.stroke.shapeFill` も確認する。
2. 線形、同心円の放射状、焦点オフセットありの放射状を、位置が均等・不均等なストップと透明度を含めて Animate と対象 Lottie player で画素比較する。
3. 回転、非一様 scale、shear、repeat / reflect、Linear RGB を独立に検証する。特に楕円状の放射グラデーションで行列と Lottie の座標・変換順序が一致するか確認する。
4. 色・位置・alpha のアニメーション、ストップ数の変化、単色との混在、複数図形、symbol、Canvas、gradient stroke を確認する。Lottie の `g.p` は色ストップ数を持つが、アニメーション途中の個数変化の扱いは未確認。
5. 自動テストは抽出から wire、parser、変換まで通し、未対応条件では診断が失われないことも検証する。VM テストと実機の証拠は区別する。

線形・放射状の直接表現は仕様上の候補であり、焦点や色の再現性、各 player の互換性は未検証。alpha と行列についての後続実機検証は以下を参照。

## 実機読み戻し（2026-11-25）

証拠: `verification-runs/probe-gradient-readback-20261125T092718Z-24970-rerun2/summary.json`、同ディレクトリの `gradient-readback.txt` と `png/animate.png`。新規 fixture に対する必須チェック 30/30 が通過した。Animate の既存文書は実行前後ともなかった。

- 線形・放射状の `contour.fill` から style、colorArray、posArray、matrix、focalPoint、overflow、linearRGB を読み戻せた。overflow は `Repeat`、`Extend`、`Reflect` のように先頭大文字だった。
- `fill.alpha`、`colorAlphaArray`、`alphaArray` は今回の fixture でいずれも undefined。`setCustomFill` で与えた8桁色は読み戻せたが、描画では先頭6桁が色として使われ、試した形式では alpha を表現できなかった。**UI で設定した stop alpha の読み戻し可否は未検証**であり、一般に取得不能とは結論しない。
- `setCustomFill` に与えた matrix と読み戻し値は一致せず、Animate による正規化が観測された。ツールバーから描いた fixture は identity を返した。行列の座標系と変換方法は未確定。
- gradient stroke の `edge.stroke.shapeFill` から gradient 情報を読み戻せた一方、`stroke.style` は `solid` だった。
- 実機 fixture 作成時は `doc.selection = []` では選択が解除されず、`doc.selectNone()` が必要だった。新規文書も直前のツール設定を引き継いだため、設定と読み戻しの明示が必要。

この時点では保存・再オープン後の値、Canvas、別バージョン、Lottie との画素比較は未検証だった。

## UI の透明度と行列の追加検証（2026-11-25）

- UI で線形グラデーションの赤ストップを alpha 84% に設定したところ、`contour.fill.colorArray` は `#FF0000D6,#0000FF` を返した。透明 PNG でも赤側 alpha 214、中央 234、青側 254 を観測した。UI 作成の塗りでは `#RRGGBBAA` として読み取れる例であり、上記 `setCustomFill` 経由の書き込み結果と混同しない。証拠: `verification-runs/probe-gradient-ui-alpha-20261125T103922Z-88227/summary.json`、`ui-readback.txt`、`png/animate-ui-alpha.png`、`ui-notes.md`。保存後の再オープン、放射状と複数透明ストップは未検証。
- 軸に平行な fixture では、線形の色範囲は gradient 座標の -819.2〜819.2、放射状の半径は 0〜819.2 とする換算が読み戻した matrix と描画に整合した。ツールバー経由の matrix 変更では、両方式で中心の移動と拡大が描画に反映された。証拠: `verification-runs/probe-gradient-matrix-20261125T103428Z-81202/summary.json`、`matrix-readback.txt`、`png/animate.png`。これは当該ケースの実測であり、回転・shear や焦点を含む一般的な変換の証明ではない。
- 選択図形への `setCustomFill` による matrix 更新は今回再正規化され、要求した移動・拡大が反映されなかった。この時点では保存後、Canvas、別バージョンおよび Lottie 側との画素比較は未検証だった。

## 保存と Lottie 描画の比較（2026-11-25）

- UI で線形 gradient の赤ストップを alpha 50% にした検証専用 FLA を保存・閉鎖・再オープンしたところ、`colorArray` は `#FF00007F,#0000FF` を返し、透明 PNG でも alpha の補間を確認した。証拠: `verification-runs/probe-gradient-ui-persist-20261125T112209Z-28634/summary.json` と同ディレクトリの FLA・PNG。
- shear のない行列では `x'=a*x+c*y+tx`、`y'=b*x+d*y+ty` としてパスを逆変換し Lottie group の位置・回転・scale を適用する試行を比較した。線形・放射状の回転と非一様拡大を含む4ケース、および上記保存済み FLA の alpha 1ケースで、lottie-web 5.13.0 と Animate の比較が設定した閾値内だった。証拠: `verification-runs/probe-gradient-lottie-transform-20261125T113203Z-38765/compare-summary.json` と同ディレクトリの画像・Lottie JSON。
- 比較は白背景合成、各図形の内側3pxを除いた領域で実施。最大チャンネル差の平均 ≤4、p99 ≤16、最大 ≤64、差32超の画素 ≤0.5% を閾値とし、5ケースの平均は 1.012〜3.063、p99 は 2〜5。輪郭部や他プレイヤーまで一致する証拠ではない。
- 比較したケースはすべて `linearRGB=false`。shear、`linearRGB=true`、repeat / reflect、焦点オフセット、gradient stroke、stop のアニメーション、Canvas、UI の Gradient Transform Tool 経由の行列は未検証。

## 実装状況（追記）

上の調査に基づき、静止した線形・放射状グラデーション塗り（透明 stop、実証済みの shear-free 回転・非一様 scale、`Extend`、`linearRGB=false`、焦点0）を `gf` として出力する実装を追加した。線形の `Repeat` は直線矩形に位置 0・255 の不透明 stop が2つある場合に有限 stop に展開する。`Reflect` は2 stop なら全期間の有限 stop 展開、3 stop なら JSFL の単一直線・軸平行 stage 矩形を gradient-local へ写した**静止した凸4頂点輪郭**を周期バンドで clip し、1 shape layer 内の周期別 native 3 stop グループ（0px overlap、最大127周期=255 expanded stop）として出力する。gradient 行列は回転（30°/180°/微小）、軸平行 non-uniform、nested/shared の合成変換を許し、相対 shear が既存の 1e-3 内で正の行列式のときだけ group transform にする。親スコープの頂点・順序・tangent をフレーム間で**厳密比較**し、自己交差・凹・変化する輪郭、shear/mirror/degenerate 行列、3 stop `Repeat`、128周期以上は `non-solid-fill`。Sutherland-Hodgman の clip は正の面積の交差を幅 epsilon で捨てず、境界上の零幅交差だけを除く。その他の対象外の `Repeat` / `Reflect`、`linearRGB=true`、shear、負の行列式、焦点オフセット、gradient stroke、stop アニメーションの診断は [Lottie diagnostics](lottie-diagnostics.md#gradient-fills) を参照。抽出・wire・変換のテストは `server/test/lottie/{extraction-contours,extraction-symbols,convert-gradients}.test.ts`、変換規則の根拠は上記の実機プローブ。実 exporter の出力を使った後続比較は以下を参照。

## exporter 出力の限定比較（2026-11-25）

`verification-runs/gradient-extra-20261125-213952-2253/summary.json`、`json-assertions.json`、`probe-final.log` は、実 exporter → lottie-web 5.13.0 の静止矩形5ケース（線形・放射状の回転／非一様 scale と線形 stop alpha）について、`gf` 構造・stop・matrix の検査と Animate 原画との画素比較が通ったと記録している。白背景、矩形端から3pxを除く内部を対象とし、平均 ≤4、p99 ≤16、最大 ≤64、差32超 ≤0.5% の閾値を使用。元文書の `isModified`、currentFrame、currentLayer、selection 属性およびファイル hash は前後一致した。

`unverified:` この probe は strict smoke replay の対象形式でなく、18の無関係な tween グループが skipped となるため品質ゲートを通過していない。

追加の実機 probe `verification-runs/gradient-boundaries-20261125T135700Z/summary.json` は、静的1フレームの gradient について、キーフレーム境界（保持される gradient と後続キーフレームから出現する gradient、部分範囲 3–7 を含む）、同一レイヤーで gradient 図形の上に solid Graphic インスタンスを重ねた描画順、中心 stop が 50% 透明の放射状 gradient を、Animate の PNG と lottie-web 5.13.0 の画素比較で確認した。これは各ケースの個別チェックであり、strict smoke replay や全体の品質ゲート通過を意味しない。同 probe で、同一レイヤーの重複図形は 1 要素に融合し、4 点矩形でない多角形は `curve` として全体が欠落する（`non-solid-fill` は報告されない）ことを確認した。

`verification-runs/gradient-keyframe-change-20261125T141519Z/summary.json` は、frame 5 で stop 色が変わるケースと stop 位置が変わるケースを blank keyframe からの描き直しで作成し、全範囲 1–8 と部分範囲 3–7 を確認した。どちらも全フレームで `non-solid-fill`（全範囲 16 件、部分範囲 10 件）が返り、出力 JSON に layer も `gf` もなく、lottie-web の描画は空白だった。これは ad-hoc probe で strict smoke replay の証拠ではない。

`unverified:` gradient がインスタンスより上になる逆順（試した JSFL 操作では作成できなかった）、コピーしたキーフレームの fill を直接編集する経路、stop のアニメーションや Tween の stop 値、1スロット3種類以上の gradient 変化、stop 数・linearRGB・overflow・焦点の変更、輪郭頂点・エッジ、別 player、Tween 時のコピー cleanup、Canvas は引き続き未検証。

## repeat / reflect の対応可能性（2026-11-25）

**仕様上の位置づけ。** Lottie の `gf` は `s`/`e`/`t`/`g`/`h`/`a`/`r` を持ち、repeat / reflect に相当する spread mode を持たない（[Gradient Fill](https://lottie.github.io/lottie-spec/latest/specs/shapes/#gradient-fill)）。Animate の overflow を直接表現する属性はなく、可視範囲の stop を有限個に展開する方法が候補になる。lottie-web 5.13.0 の SVG 実装は色・不透明度の両 gradient に `spreadMethod="pad"` を固定しており（[SVGGradientFillStyleData.js](https://raw.githubusercontent.com/airbnb/lottie-web/v5.13.0/player/js/elements/helpers/shapes/SVGGradientFillStyleData.js)）、範囲外は端の色で塗られる。SVG 2 は stop offset を 0〜1 にクランプし、同じ offset の stop は後者が重なり点の色を決めると定義する（[SVG 2 §14.2.4.3](https://www.w3.org/TR/SVG2/pservers.html#StopElement)）。この重複 stop の境界が SVG 以外の Lottie プレイヤーでも同じに描かれるかは未検証。

**実機の読み戻しと描画。** Animate 2027（27.0.0, macOS）の使い捨て AS3 fixture 6ケースで、linear は ramp 100px・rect 300px（3周期）と両端が部分周期の rect 260px、radial は半径25px・100x100 rect（2.83周期）を `Repeat` / `Reflect` で作成した。読み戻しは全ケース `Repeat` / `Reflect`（先頭大文字）と `linearRGB=false` を返した。描画は linear repeat が 100px ごとの青→赤ハードエッジ、linear reflect が境界で連続する三角波、radial repeat が半径25pxごとのリング状ハードエッジ、radial reflect が半径方向に連続する三角波だった。50% 透明の赤 stop は周期ごとに alpha 127→255 へ補間され、repeat のハードエッジで alpha も跳ぶ。証拠: `verification-runs/gradient-overflow-20261125T142547Z/summary.json`、`animate/readback.txt`、`animate/samples.json`、`animate/png/animate-01.png`。

**手書き Lottie の有限 stop 展開（実 exporter ではない）。** 可視範囲だけを stop に展開し、linear は `s`/`e` を可視 local x 範囲（線形軸投影）、radial は `s=(0,0)`、`e=(可視最大 local 半径,0)` にした。group transform は Animate の行列から生成し、stop 数は6〜7。Animate PNG と lottie-web 5.13.0 を白背景合成・内側3px除外で比較した（平均 ≤4 / p99 ≤16 / 最大 ≤64 / 差32超 ≤0.5%）。linear reflect は strict で一致（平均1.65、p99 4、最大4）。linear repeat は strict で平均3.35、p99 4、最大254、差32超0.68% と不合格だが、repeat のハードエッジ列（±1.5px）を除くと平均1.61、p99 4、最大4 で一致する。alpha 付き repeat は strict 平均3.33、ハードエッジ除外で平均1.60、p99 5、最大6。部分周期は strict 平均2.09、除外で平均1.08、p99 3、最大3。radial は repeat が strict 平均13.95、p99 247、ハードエッジ除外でも平均7.56、p99 13、1px シフトで平均2.58、reflect が strict 平均10.62、p99 19 で、2px シフトで平均2.08 まで下がるが strict 閾値には未達。radial の1〜2px の位相ずれの原因は未確定（Animate のラスタライズと SVG の画素中心の差が候補だが特定していない）。サイズは2 stop の baseline 856〜865 bytes に対し、展開後が996〜1140 bytes（6〜7 stop）で、stop 数にほぼ比例して増える。証拠: 同 run の `handwritten/result.json` と `handwritten/*.json`・`handwritten/png/`。

**実 exporter の初期結果。** この調査時点では、同じ fixture を `export_lottie` にかけると6レイヤーすべてが `non-solid-fill` で、出力 layer 0 / `gf` 0 だった（`verification-runs/gradient-overflow-20261125T142547Z/exporter/result.json`）。その後、直線矩形と端点の不透明2 stop の有限 stop 展開、および `Reflect` の不透明3 stop（0・中間・255）の周期別 native 3 stop スライスを追加した（3 stop は JSFL の静止軸平行 stage 矩形を gradient-local へ写した凸4頂点を周期 clip する。回転/非一様 gradient matrix と nested/shared transform を含み、自己交差・凹・変化する輪郭は `non-solid-fill`。`server/test/lottie/{extraction-contours,convert-gradients}.test.ts`）。

**実 exporter での線形 Reflect 比較。** 100px のランプを中央に置いた幅260pxの矩形（両端が途中の周期で切れる）で、Animate の `Reflect`、不透明2 stop、矩形と行列を読み戻した。`export_lottie` は診断なしで1つの `gf` を出力し、3周期を覆う青→赤→青→赤の4 stop を生成した。lottie-web 5.13.0 SVG との比較は輪郭の3pxのみ除外し、反射境界込みで平均1.746、p99 4、最大4。元FLAは clean のまま、フレーム・レイヤー・選択の記録とファイルハッシュは前後一致し、一時コピーも残らなかった。probe は hold key を静止パスとして読んだため終了コード1だったが、保存済みJSONとPNGの再解析で hold key の4頂点と両反射境界の比較が通過した。実機の再実行や strict smoke replay は行っていない。証拠: `verification-runs/gradient-reflect-export-20261125T152529Z/summary.json`、`analysis.json`、`probe.log`。

**実 exporter での線形 Repeat 比較。** `Reflect` と同じ260px幅、中央100pxランプの矩形で、Animate から `Repeat` と不透明2 stop を読み戻した。`export_lottie` は診断なしで1つの `gf` を生成し、3周期を覆う6 stop のうち、1/3 と2/3で青→赤を同じ位置に置いた。lottie-web 5.13.0 SVG との全内部画素比較（輪郭3pxのみ除外）は平均3.735、p99 4、最大254で不合格。差32超の188画素はすべて境界の指定帯にあり、±1.5pxの帯を除いた比較は平均1.731、p99 4、最大4で通過。生成JSONは整形済み6,439 bytes、空白を除くと1,302 bytes。元FLAの状態、ファイルハッシュ、一時コピーの有無は前後一致。証拠: `verification-runs/gradient-repeat-export-20261125T154205Z/summary.json`、`analysis.json`、`probe.log`。strict smoke replay の証拠ではない。

**不透明3 stop の線形 Reflect（構造/VM とオフライン seam 実験）。** 0・中間・255 の不透明3 stop を持つ `Reflect` は、JSFL の単一直線・軸平行 stage 矩形を gradient-local へ写した静止凸4頂点輪郭を周期バンドで clip し、1 shape layer 内に周期ごとの native 3 stop グループ（0px overlap、境界色を共有）として出力する。gradient 行列の回転（30°/180°/微小）、軸平行 non-uniform、nested/shared 合成は、既存の相対 shear 1e-3 内・正行列式の範囲で扱う。親スコープの頂点・順序・tangent はフレーム間で厳密比較し、自己交差・凹・変化する輪郭、shear/mirror/degenerate 行列、3 stop `Repeat`、128周期以上は `non-solid-fill`。pre-redesign の保存済み 3周期 axis-aligned product JSON は lottie-web 5.13.0 SVG/Canvas で保存済み Animate PNG と11領域すべて pass（最大差 ≤4、SVG/Canvas byte-identical; `verification-runs/reflect-slices-product-check-20261125T234045Z/`）。clip redesign 後の最終 product 出力も同じ11領域・同じ仮基準で再実行し、SVG/Canvas とも全11領域 pass、描画 SVG/Canvas は byte-identical `c0c9a1dd…`（`verification-runs/reflect-clip-product-20261126T011545Z-final2/`）。最終 product JSON は 2766 B compact / 13241 B pretty（`0235f85e…`）で、共有境界修正により pre-redesign の 2802 B / 13277 B（`2e2da7fa…`）とは byte-identical ではないが、描画は同一で11領域は pass。最終 run では回転 gradient matrix・軸平行 non-uniform・nested symbol parent opacity 50 の product 出力も dense/7-stop 連続参照と比較し、100% は alpha 1・seam deficit/excess 0、50% SVG は alpha 0.50196・deficit/excess 0、50% Canvas の回転/nested 斜め seam は sparse excess max 0.1176 / seam 帯の0.1845%（色 max 30）、軸平行 non-uniform の縦 seam は excess 0、alpha deficit は全ケース0だった。product は zero overlap、hand-built control の 0.25px overlap 二重合成は product ではない。新 clip 方式の axis-aligned isotropic 3-period は実機 probe `verification-runs/reflect-clip-3stop-live-20261126T020456Z/` で 19/19 checks pass（矩形 mean 1.7858 / max 4、1 layer 3 native 3-stop groups、元文書の isModified/frame/layer/selection 不変）を確認した。回転（実測 29.988°）と軸平行 non-uniform の 3 stop Reflect は実 Animate exporter probe で既存矩形基準を通過した（矩形 mean 1.4431 / max 4、mean 1.7858 / max 4、`verification-runs/reflect-clip-3stop-live-edges-20261126T035541Z-final4/`）。回転・scaled nested symbol は 1px AA 境界で矩形基準を超え（max 128）、通常の単色 nested 対照でも同種の境界差が再現するため Reflect 固有ではない（`verification-runs/reflect-clip-3stop-solid-export-20261126T055217Z/`）。実測座標の raw shape 対照では四隅を固定すると nested Lottie 変換は差を追加せず、残差は Animate のラスタ側に残り原因は未確定（`verification-runs/reflect-clip-3stop-raw-shape-20261126T082143Z-measured/`）。50% parent opacity の Graphic では 400x200・1x・lottie-web 5.13.0 の比較で Animate と product SVG が矩形全体 max 3、seam 帯の alpha 過不足は一様な 127/128 量子化差のみ、同じ JSON の Canvas は周期境界の2pxで alpha 最大 +0.1216（色 max 31）、100% では SVG/Canvas 一致だった（`verification-runs/reflect-clip-parent50-live-20261126T084513Z/`）。専用の合否基準はないため数値として扱い、SVG をこのケースの再生選択とする（bitmap fallback は実装しない）。微小な非ゼロ回転も実 Animate で確認した（公称0.5°・実測0.487124°、直接stage図形・SVG・1フレーム、矩形全体 mean 1.7549 / max 4、18/18 checks、元FLA状態/hash不変; `verification-runs/reflect-clip-3stop-tiny-rotation-20261126T090259Z/`）。180°（実測180°、mean 1.6145 / max 4）とさらに小さい0.085965°（mean 1.7648 / max 4）も同じ基準を通過し（`verification-runs/reflect-clip-3stop-angles-20261126T093149Z/`）、3フレームでGraphicの位置をx=180→200→220へ動かした比較も全フレーム合格した（case mean 約2.96 / max 6、診断0; `verification-runs/reflect-clip-3stop-frames-20261126T093652Z-rerun/`）。nested Graphicは実測0.500061°を `instance.matrix` 直接代入で作成すると量子化後もsimilarity（shear 0）になり、case領域はmean 2.5905 / max 64で合格したが、変更していないfull stage基準ではmax 66（>64、32超0.4265%）で不合格。32超の326画素はすべて1px AA境界から0.49 local units以内、erodeした内部のmaxは6だった（`verification-runs/reflect-clip-3stop-nested-matrix-20261126T104728Z/`）。`unverified:` 残りの未検証項目は `docs/lottie-diagnostics.md` の gradient 節（単一の一覧）を参照。最終 round の full live smoke `verification-runs/smoke-2026-11-26T02-05-34-421Z-82625` は 14/14 PASS、lottie render `verification-runs/lottie-render-2026-11-26T02-06-34-718Z-3598` の strict replay は exit 0、`npm test` は 858 pass / 1 skip。hand-built のオフライン合成 seam 対照 (`verification-runs/reflect-slice-seam-rotated-20261126T002436Z/summary.md`) は 30° 回転3周期・layer opacity 100/50・overlap 0/0.25px・SVG/Canvas を比較し、7stop 自体の量子化（単一連続 7stop vs 769stop dense 参照: 100% interior mean 4.2/max 13、50% 2.2/7）と継ぎ目/opacity を分離した。100% は両 renderer で seam 帯の alpha deficit/excess 0（色 mean 3.1/max 7）、50% SVG は opacity 1回適用（alpha 0.50196、1.67/4）、50% Canvas の 0.25px overlap は二重合成（alpha 約0.61-0.67、mean 4.8/max 45、seam 帯の11.4%）、zero overlap は疎な excess（0.1-0.2%、max 31）。product は zero overlap を採用する。回転・微小回転・非一様・nested/shared の画素品質、50% parent opacity の実 Animate/他 player の seam は `unverified:`。0/1/4px overlap の比較と full-path mask/slice 対照は `verification-runs/reflect-slice-evaluation-20261125T232456Z/` と `verification-runs/reflect-native3stop-control-20261125T230541Z/`（旧 axis-aligned 対照）。

**限界。** 以下は未検証または対象外。

- 繰返し回数は linear 3周期（300px / 100px ramp）と radial 2.83周期（100px / 半径25px）まで。これ以上の回数と、可視範囲が周期の整数倍から大きく外れる場合の stop 数・サイズは未測定。
- 手書き Lottie の境界比較は周期に一致する4ケースと、両端が部分周期の1ケースのみ。repeat のハードエッジは Animate が1pxでアンチエイリアスし SVG はハードストップになるため、別集計では ±1.5px 列を除外した。この境界の非 SVG プレイヤー互換性は未検証。
- 透明度は linear repeat の50% stop 1ケースのみ。radial の透明 stop、複数の透明 stop、alpha のみ変化する境界は未検証。
- 実機画素比較で確認した範囲は次に限る。
  - 2 stop `Extend` の線形・放射状の shear-free 回転・非一様 scale（`verification-runs/gradient-extra-20261125-213952-2253/summary.json`）。
  - 軸平行・等方 scale の 3 stop Extend（`verification-runs/gradient-extend-3stop-20261125T224922Z/`）。
  - linear repeat / reflect の軸平行・等方 scale の 2 stop。
  - 旧方式 3 stop Reflect（後述の2 band 仮基準未達を含む）。
  - 新 clip 方式 3 stop Reflect の axis-aligned isotropic 3-period（後述）。
  - 新 clip 方式は回転（実測 29.988°）と軸平行 non-uniform が実 Animate 画素比較で既存矩形基準を通過し（`verification-runs/reflect-clip-3stop-live-edges-20261126T035541Z-final4/`）、nested/shared は同 probe で 1px AA 境界のみ基準超過（単色対照でも再現）。
  - 微小な非ゼロ回転は実 Animate 画素比較で通過（公称0.5°・実測0.487124°、`verification-runs/reflect-clip-3stop-tiny-rotation-20261126T090259Z/`）。
  - 180°（実測180°）と0.085965°も通過し（`verification-runs/reflect-clip-3stop-angles-20261126T093149Z/`）、180°・実測2°・実測0.0254°を1回の3フレーム probe で再測定し、180°と0.0254°は通過、2°は輪郭帯を除いた case 内部で mean 2.65・p99 5・max 65（基準64を1超過）で基準未達だった（超過約211画素は上辺 y=45〜50 の階段状 AA 輪郭に限る。下辺・左右辺は未確認。Animate は 2° で x/y を200.05/100.05に補正した。同 run の保存 PNG を後から解析した結果、2° フレームの Animate 側輪郭帯 alpha は 63/127/191 の 1/4 刻みが約488画素（輪郭帯約550画素中）を占め、180°・0.0254° の軸平行フレームには輪郭帯がない。超過画素の差は64前後（1/4 段）で、Animate の authoring ラスタライザが浅い角度の辺の被覆率を4段階に量子化することが原因と推定する（未検証の推定、他角度・他辺は未確認）。
  - 変換側の欠陥ではない見込みで、基準は緩めていない。`pixel-compare` は部分 alpha を持つ画像に限り、alpha が隣と段差になる画素も輪郭帯に含めるよう改め、同 run の保存 PNG を再評価すると case 内部は max 6・mean 2.37・輪郭帯 6.6% で通過する（オフラインの再評価、`verification-runs/reflect-clip-3stop-rotations-20261126T221435Z/`）。
  - 新 compare で同 probe を実 Animate で再実行し全チェック通過した（`verification-runs/reflect-clip-3stop-rotations-rerun-20261127T000500Z/`、2°の輪郭帯は2.7%）。
  - dotLottie 0.83.2 (WASM) は周期ごとの clip band 縁を独立にアンチエイリアスし、共有境界に ~1px の部分 alpha seam を残す（Animate の単一 shape はそこで不透明。旧 compare では 5/7 フレームが max 65 vs 64 で超過、`verification-runs/dotlottie-renderer-20261127T050654Z/`）。`pixel-compare` は描画側（actual）の部分 alpha も輪郭帯に含めるよう改め、既存エクスポートの再描画で全36比較が通過した（interior mean <= 1.28 / max 7、`verification-runs/dotlottie-renderer-band-20261127T051953Z/`）。
  - 3フレームの位置アニメも合格（`verification-runs/reflect-clip-3stop-frames-20261126T093652Z-rerun/`）。
  - 作成可能な最小回転（matrix 1単位、約0.0143°。これより小さいと読み戻しは0）も実 Animate と一致した（max 4、`verification-runs/reflect-clip-3stop-min-angle-20261126T133812Z/`）。
  - shear（1e-3超）と焦点オフセットは対象外で `non-solid-fill`。
- 実機の 3 stop `Reflect` 比較は旧方式の `verification-runs/gradient-reflect-3stop-20261125T223939Z/`（ad-hoc probe。矩形全体は平均3.455 / max 8で通過したが、2 band が仮基準 mean ≤4 未達: rightMirror 5.901、leftIntermediate 6.527）と、新 clip 方式の axis-aligned isotropic 3-period `verification-runs/reflect-clip-3stop-live-20261126T020456Z/`（19/19 checks、矩形 mean 1.7858 / max 4、3 native 3-stop groups、元文書状態不変）に限る。新 clip 方式の回転・非一様 scale・nested/shared は同じ保存済み Animate PNG に対するオフライン lottie-web 比較（`verification-runs/reflect-slices-product-check-20261125T234045Z/`、`verification-runs/reflect-clip-product-20261126T011545Z-final2/`）と VM/synthetic 参照のみで、実機 exporter 実行ではない。新 clip 方式の回転（実測 29.988°）と軸平行 non-uniform は実 Animate exporter probe で既存矩形基準を通過し、nested/shared は同 probe で 1px AA 境界のみ基準超過（通常の単色 nested 対照でも再現するため Reflect 固有ではない。symbol/precomp なしの単色の回転・拡大縮小した生矩形でも同じ AA 境界差（boundary mean 0.1238、nested 0.1237）が再現し、頂点は行列の角から最大0.040px（twip 量子化）で一致するため、原因は product の変換計算ではなく Animate のラスタライズ/実効描画行列と lottie-web SVG の差である。単一矩形・1フレーム・SVG のみ、symbol 経路の追加 centroid ずれ約0.05-0.1px は Animate 同士の symbol/raw 描画でも出る（centroid差 (0.116,0.083)px、面積差0.16%、`verification-runs/reflect-clip-3stop-symbol-vs-raw-animate-20261126T135500Z/`）ため product 起因ではない: `verification-runs/reflect-clip-3stop-direct-shape-20261126T132946Z/`）。Canvas の周期境界 alpha 超過は単色 fill でも同一2画素に出るため lottie-web Canvas の性質で、グラデ起因ではない（`verification-runs/reflect-clip-canvas-alpha-solid-control-20261126T135000Z/`）。13フレームの回転（0〜約30°）・拡大縮小（1〜1.2）・位置 tween は Graphic と MovieClip インスタンスの両方で、差が輪郭から1.5px以内に限られる（`verification-runs/reflect-clip-3stop-long-rotscale-graphic-20261126T140500Z/`、`verification-runs/reflect-clip-3stop-long-rotscale-mc-20261126T140500Z/`; 境界 max 最大128のため画素基準は不合格のまま）。静止した MovieClip 内の MovieClip（平坦化、`nested-movieclip`）も1フレームで同じ1px外周差のみ（`verification-runs/reflect-clip-3stop-mc-in-mc-20261126T134928Z/`）。残りの未検証項目は `docs/lottie-diagnostics.md` の gradient 節を参照（非矩形の輪郭は `non-rectangle` で対象外）。微小非ゼロ回転・180°・3フレームの位置アニメは実 Animate 比較済み（`verification-runs/reflect-clip-3stop-tiny-rotation-20261126T090259Z/`、`verification-runs/reflect-clip-3stop-angles-20261126T093149Z/`、`verification-runs/reflect-clip-3stop-frames-20261126T093652Z-rerun/`）。nested微小回転は行列直接代入でcase領域は合格・full stageはAA境界のみmax 66で不合格（`verification-runs/reflect-clip-3stop-nested-matrix-20261126T104728Z/`）。stop 数変更、`linearRGB=true`、stop のアニメーション・編集、Tween の stop 値は未検証。
- 静止1フレームのみ。Canvas ドキュメントと lottie-web 以外のプレイヤーは未検証。
- radial の位相ずれの原因は未確定で、strict 比較は不合格のまま。合わせ込みは別途の検証が必要。
- 手書き Lottie は probe 専用で、実 exporter の出力ではない。strict smoke replay の証拠でもない。
