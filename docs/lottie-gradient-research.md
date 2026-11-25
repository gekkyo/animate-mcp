# Animate グラデーションと Lottie の調査

調査日: 2026-11-25。仕様と既存コードの調査であり、変換後の見た目や Animate 実機の新たな検証結果ではない。

## 現状

- `BACKLOG.md` は塗り・stroke の対応を残課題としている。既存の radial を含む実機プローブは出力構造の確認であり、画素一致の証拠ではない。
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

上の調査に基づき、静止した線形・放射状グラデーション塗り（透明 stop、実証済みの shear-free 回転・非一様 scale、`Extend`、`linearRGB=false`、焦点0）を `gf` として出力する実装を追加した。`repeat` / `reflect`、`linearRGB=true`、shear、負の行列式、焦点オフセット、gradient stroke、stop アニメーションは引き続き未対応として診断し、誤出力しない（gradient stroke は `non-solid-stroke`、それ以外は `non-solid-fill`）。抽出・wire・変換のテストは `server/test/lottie/{extraction-contours,extraction-symbols,convert-gradients}.test.ts`、変換規則の根拠は上記の実機プローブ。実 exporter の出力を使った後続比較は以下を参照。

## exporter 出力の限定比較（2026-11-25）

`verification-runs/gradient-extra-20261125-213952-2253/summary.json`、`json-assertions.json`、`probe-final.log` は、実 exporter → lottie-web 5.13.0 の静止矩形5ケース（線形・放射状の回転／非一様 scale と線形 stop alpha）について、`gf` 構造・stop・matrix の検査と Animate 原画との画素比較が通ったと記録している。白背景、矩形端から3pxを除く内部を対象とし、平均 ≤4、p99 ≤16、最大 ≤64、差32超 ≤0.5% の閾値を使用。元文書の `isModified`、currentFrame、currentLayer、selection 属性およびファイル hash は前後一致した。

`unverified:` この probe は strict smoke replay の対象形式でなく、18の無関係な tween グループが skipped となるため品質ゲートを通過していない。

追加の実機 probe `verification-runs/gradient-boundaries-20261125T135700Z/summary.json` は、静的1フレームの gradient について、キーフレーム境界（保持される gradient と後続キーフレームから出現する gradient、部分範囲 3–7 を含む）、同一レイヤーで gradient 図形の上に solid Graphic インスタンスを重ねた描画順、中心 stop が 50% 透明の放射状 gradient を、Animate の PNG と lottie-web 5.13.0 の画素比較で確認した。これは各ケースの個別チェックであり、strict smoke replay や全体の品質ゲート通過を意味しない。同 probe で、同一レイヤーの重複図形は 1 要素に融合し、4 点矩形でない多角形は `curve` として全体が欠落する（`non-solid-fill` は報告されない）ことを確認した。

`verification-runs/gradient-keyframe-change-20261125T141519Z/summary.json` は、frame 5 で stop 色が変わるケースと stop 位置が変わるケースを blank keyframe からの描き直しで作成し、全範囲 1–8 と部分範囲 3–7 を確認した。どちらも全フレームで `non-solid-fill`（全範囲 16 件、部分範囲 10 件）が返り、出力 JSON に layer も `gf` もなく、lottie-web の描画は空白だった。これは ad-hoc probe で strict smoke replay の証拠ではない。

`unverified:` gradient がインスタンスより上になる逆順（試した JSFL 操作では作成できなかった）、コピーしたキーフレームの fill を直接編集する経路、stop のアニメーションや Tween の stop 値、1スロット3種類以上の gradient 変化、stop 数・linearRGB・overflow・焦点の変更、輪郭頂点・エッジ、別 player、Tween 時のコピー cleanup、Canvas は引き続き未検証。
