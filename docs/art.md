# 首页插画

首页插画由内置 imagegen 工具生成，原稿以 PNG 格式输出，保留原始尺寸并转码为 [public/tree.webp](../public/tree.webp)。树洞标志、头像、棋盘和飞机由项目代码绘制。下方保留最终生成提示词。

> Use case: illustration-story. Create a beautiful highly designed panoramic header graphic illustration for an anonymous "Tree Hollow" community. Ultra-wide 3:1 landscape horizontal banner crop. Plain solid PURE WHITE backdrop. A clever, delightful original modern Japanese stationery editorial spot illustration, warm vintage children's picture book print. A very cute chubby solid ink-black kitty, with big white oval eyes, tiny peach cheeks and upright little triangular ears, leans out of a large dark round oval hollow in a chunky orange ochre tree, white paws resting on its edge. The cat looks curiously towards a single large off-white folded paper airplane outlined in charcoal soaring towards it from the left, trailing a long looping dashed black line. The air is scattered with just a few tiny sparkle stars, small breeze marks and a couple of floating leaves. Composition matters: The main focal point kitty and hollow are at 69% across and exactly vertically centered. The curving gnarled thick warm golden-orange tree trunk, with few lovely organic bark lines and knots, rises off the bottom edge and cuts off through the top edge. Soft clusters of bold sage and olive leaves with branches enter from the upper right, reaching slightly across top. Playful clumps of sage green and golden grasses, two tiny simple white wildflowers and a tiny vermilion mushroom at the tree base along the lower right silhouette reaching the right and bottom edges. On the left half the single dynamic paper plane at 32% across mid-height and dotted trail have lots of pure white breathing room around them; leave the very left edge entirely white. No other animals. Distinct, bold black uneven ink outline, minimal flat fills, gentle speckled ink grain, whimsical, super charming chunky shapes legible when small, flat limited retro palette of marigold, orange, light apricot, off-white, muted olive and sage green, charcoal black. Balanced asymmetrical, precise graphic design. No background scenery, no sky colors, no text, no letters, no words, no UI, no gradients or shading, no border, no watermark. Full bleed at right/top/bottom.

## 飞行派对

大厅使用原创[小熊猫飞行员封面](../public/games/party.webp)。内置 imagegen 按红色螺旋桨飞机、空中小岛和蓝天白云的场景描述生成，转为 1120 × 560 WebP。

### 立体棋盘

[航道规则](../src/games/party/route.js)定义六个出发点、公共格类型和三个主题。[棋盘图集](../src/games/party/atlas.ts)将 52 格公共航道排成十字，给每座机场分配四个停机位和六格冲刺跑道。绿队或粉队入座时，两个对角的机场各一分为二，新增两条对角跑道。公共格号保持不变。

[地形模型](../src/games/party/terrain.ts)用 Three.js 构造棋盘底座、倒角棋格、塔台、风向袋和中央奖杯。珊瑚港的棕榈、金砂峡谷的仙人掌和极光雪境的雪松都由几何体生成。静态地形合并为两张网格，一张承载图集纹理，另一张用顶点色和光照表现立体边缘与地标。

[机队模型](../src/games/party/fleet.ts)包含双翼机、喷气机、小火箭、骰子、护盾与抵达特效。[场景](../src/games/party/world.ts)根据服务端下发的逐格路径播放起飞、编队、跳跃和折返动画，并把旋转、缩放后的棋盘投影到 Phaser 的可见画布。视角和机位不变时复用静态图层，飞行和掷骰只重绘动态部分。WebGL 2 不可用时，场景沿用相同坐标和图集绘制平面棋盘。

### 轮间小游戏

全桌共享[随机赛程与计分规则](../src/games/party/minis.js)。[跳跃和穿环](../src/games/party/motion.ts)、[触控场景](../src/games/party/taps.ts)和[海岛夺宝](../src/games/party/treasure.ts)使用项目内的 [Canvas 绘图工具](../src/games/party/art.ts)，由 Phaser 场景处理手势与动画。
