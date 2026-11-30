/**
 * 从 Q2.fire 的美术节点和标记点读取关卡几何，并负责针头命中、拔针动画和金币绘制。
 * Q2Flow 使用 geometry 创建碰撞体。每帧物理结算完成后，render 读取金币状态更新画面。
 */
import Q2Flow from './Q2Flow';
import {
    BOARD_HEIGHT, BOARD_WIDTH, COIN_COUNT, LevelGeometry, Point, REFERENCE_BOTTLE,
} from './Q2Level';

interface BoardNodes {
    pins: cc.Node[];
    pinStarts: cc.Node[];
    pinEnds: cc.Node[];
    coinLayer: cc.Node;
    reservoir: cc.Node;
    bottle: cc.Node;
    bottleGuidePoints: cc.Node;
    bottleSensorPoints: cc.Node;
    pocketFloorPoints: cc.Node;
    pocketDividers: cc.Node;
    pocketSensorPoints: cc.Node;
    leftWallPoints: cc.Node;
    rightWallPoints: cc.Node;
}

// 瓶内一排金币的关卡 y、左边界和右边界。
type Row = [number, number, number];

/**
 * 生成入瓶金币的显示位置。相邻行错开半格，再根据金币序号加少量固定偏移。
 * @param rows 自下而上的各行范围，让先入瓶的金币先铺在瓶底。
 * @param spacing 同一行相邻位置的横向间距。
 * @returns 按入瓶顺序分配的显示位置。
 */
function fillPositions(rows: Row[], spacing: number): Point[] {
    const positions: Point[] = [];
    rows.forEach(([y, left, right], row) => {
        for (let x = left + (row % 2) * spacing / 2; x <= right; x += spacing) {
            const index = positions.length;
            positions.push({ x: x + (index * 13 % 7 - 3) * 0.6, y: y + (index * 11 % 7 - 3) * 0.45 });
        }
    });
    return positions;
}

const bottle = fillPositions([
    [575, 82, 113], [570, 76, 120], [565, 73, 122], [560, 72, 124],
    [555, 71, 125], [550, 70, 127], [545, 69, 128], [540, 68, 128],
    [535, 66, 130], [530, 67, 129], [525, 68, 128], [520, 71, 125],
    [515, 74, 121], [510, 80, 116],
], 4.6);

/**
 * 把关卡左上角坐标转换为 Cocos 的中心坐标，用来摆放关卡节点的直接子节点。
 * @param node 要摆放的子节点。
 * @param point 以关卡左上角为原点、y 向下的位置。
 */
function setBoardPosition(node: cc.Node, point: Point) {
    node.setPosition(point.x - BOARD_WIDTH / 2, BOARD_HEIGHT / 2 - point.y);
}

/**
 * 将一个节点内的局部点经由世界坐标转换到另一个节点，保留两边节点层级的变换。
 * @param parent 目标坐标系所在的节点。
 * @param marker 源坐标系所在的节点。
 * @param local 源节点内相对锚点的坐标，默认取锚点本身。
 */
function relativePosition(parent: cc.Node, marker: cc.Node, local = cc.v2(0, 0)): cc.Vec2 {
    return parent.convertToNodeSpaceAR(marker.convertToWorldSpaceAR(local));
}

/**
 * 读取场景标记的锚点，并返回它相对于关卡左上角的位置。
 * @param board 定义关卡坐标系的节点。
 * @param marker 要读取的场景节点，例如针尖、瓶口或封底槽标记。
 */
function markerPosition(board: cc.Node, marker: cc.Node): Point {
    const { x, y } = relativePosition(board, marker);
    return { x: x + BOARD_WIDTH / 2, y: BOARD_HEIGHT / 2 - y };
}

/** 读取场景中一组线段的起点和终点，顺序与编辑器里的连线一致。 */
function segmentMarkers(board: cc.Node, markers: cc.Node): [Point, Point] {
    const [start, end] = markers.children;
    return [markerPosition(board, start), markerPosition(board, end)];
}

/** 在指定父节点下创建一个空节点，作为金币或针头高亮的显示载体。 */
function layer(name: string, parent: cc.Node): cc.Node {
    const node = new cc.Node(name);
    node.parent = parent;
    return node;
}

/**
 * 在指定父节点下创建带贴图的显示节点，返回 Sprite 组件供后续换帧使用。
 * width 和 height 是节点的显示尺寸，换贴图时继续使用这个尺寸。
 */
function sprite(parent: cc.Node, name: string, frame: cc.SpriteFrame, width: number, height: number): cc.Sprite {
    const node = layer(name, parent);
    const result = node.addComponent(cc.Sprite);
    result.sizeMode = cc.Sprite.SizeMode.CUSTOM;
    result.spriteFrame = frame;
    node.setContentSize(width, height);
    return result;
}

export default class Q2Board {
    public readonly geometry: LevelGeometry;
    private readonly pinNodes: cc.Node[];
    private readonly pinPositions: Point[];
    private readonly removalDirections: Point[];
    private readonly coinSprites: cc.Sprite[];
    private readonly coinOrigin: cc.Vec2;
    private readonly coinXAxis: cc.Vec2;
    private readonly coinYAxis: cc.Vec2;
    private readonly highlight: cc.Node;

    /**
     * 提取拉针与容器的实际几何，保存针的初始位置和拔出方向，预建可跨局复用的金币贴图和高亮。
     * @param node 作为几何尺寸与坐标基准的关卡节点。
     * @param nodes 从 Q2.fire 绑定的针、标记点和显示层。
     * @param coinFrames 金币转动时循环使用的贴图帧。
     */
    constructor(public readonly node: cc.Node, nodes: BoardNodes, private readonly coinFrames: cc.SpriteFrame[]) {
        this.pinNodes = nodes.pins;
        this.pinPositions = this.pinNodes.map(pin => ({ x: pin.x, y: pin.y }));
        this.removalDirections = this.pinNodes.map((pin, index) => {
            const end = relativePosition(pin.parent, nodes.pinEnds[index]);
            return { x: pin.x - end.x, y: pin.y - end.y };
        });
        this.geometry = {
            pins: this.pinNodes.map((pin, index) => ({
                handle: markerPosition(node, pin),
                start: markerPosition(node, nodes.pinStarts[index]),
                end: markerPosition(node, nodes.pinEnds[index]),
            })),
            mouth: markerPosition(node, nodes.reservoir),
            bottle: markerPosition(node, nodes.bottle),
            bottleGuide: segmentMarkers(node, nodes.bottleGuidePoints),
            bottleSensor: segmentMarkers(node, nodes.bottleSensorPoints),
            pocketFloor: segmentMarkers(node, nodes.pocketFloorPoints),
            pocketDividers: nodes.pocketDividers.children.map(divider => segmentMarkers(node, divider)),
            pocketSensor: segmentMarkers(node, nodes.pocketSensorPoints),
            // 墙段按编辑器层级里的子节点顺序连接，点的名称只用于辨认。
            leftWall: nodes.leftWallPoints.children.map(marker => markerPosition(node, marker)),
            rightWall: nodes.rightWallPoints.children.map(marker => markerPosition(node, marker)),
        };

        // 预先记录关卡原点和两条单位轴在金币层的位置，每帧用它们换算金币坐标。
        this.coinOrigin = relativePosition(nodes.coinLayer, node);
        this.coinXAxis = relativePosition(nodes.coinLayer, node, cc.v2(1, 0)).sub(this.coinOrigin);
        this.coinYAxis = relativePosition(nodes.coinLayer, node, cc.v2(0, 1)).sub(this.coinOrigin);

        this.coinSprites = Array.from({ length: COIN_COUNT }, (_, index) => {
            const size = 10 + index * 7 % 3;
            return sprite(nodes.coinLayer, `流动金币 ${index + 1}`, coinFrames[index % coinFrames.length], size, size);
        });

        this.highlight = layer('针环高亮', this.node);
        const ring = this.highlight.addComponent(cc.Graphics);
        ring.lineWidth = 2;
        ring.strokeColor = new cc.Color(148, 232, 255, 210);
        ring.circle(0, 0, 13);
        ring.stroke();
        this.reset();
    }

    /** 重开时清除高亮、恢复针的位置和透明度，并停止上一局尚未结束的拔针动画。 */
    public reset() {
        this.hover(-1);
        this.pinNodes.forEach((rod, index) => {
            cc.Tween.stopAllByTarget(rod);
            rod.active = true;
            rod.opacity = 255;
            const origin = this.pinPositions[index];
            rod.setPosition(origin.x, origin.y);
        });
        this.coinSprites.forEach(coin => { coin.node.opacity = 255; });
    }

    /**
     * 将输入点换算到关卡坐标，选择 21 像素范围内最近的可拔针头。
     * @param screenPoint Cocos 输入事件的位置。
     * @param available 与关卡拉针顺序一致的可用状态。
     * @returns 命中的拉针下标，未命中时返回 -1。
     */
    public pinAt(screenPoint: cc.Vec2, available: boolean[]): number {
        const local = this.node.convertToNodeSpaceAR(screenPoint);
        const x = local.x + BOARD_WIDTH / 2;
        const y = BOARD_HEIGHT / 2 - local.y;
        let nearest = -1;
        let best = 21 * 21;
        this.geometry.pins.forEach((pin, index) => {
            const distance = (pin.handle.x - x) ** 2 + (pin.handle.y - y) ** 2;
            if (available[index] && distance < best) {
                nearest = index;
                best = distance;
            }
        });
        return nearest;
    }

    /** 将高亮圈移到指定针头上，传入 -1 时隐藏。 */
    public hover(index: number) {
        this.highlight.active = index >= 0;
        if (index >= 0) {
            setBoardPosition(this.highlight, this.geometry.pins[index].handle);
        }
    }

    /**
     * 播放指定针的拔出动画。先向针尖方向回推一小段，再朝针头方向快速抽出并淡出。
     * 调用此方法前，Q2 已通过 Q2Flow.pull 移除对应的物理阻挡。
     */
    public pull(index: number) {
        const rod = this.pinNodes[index];
        const direction = this.removalDirections[index];
        const { x, y } = rod;
        this.hover(-1);
        cc.tween(rod)
            .to(0.08, { x: x - direction.x * 0.08, y: y - direction.y * 0.08 }, { easing: 'quadOut' })
            .to(0.28, { x: x + direction.x * 1.25, y: y + direction.y * 1.25, opacity: 0 }, { easing: 'quadOut' })
            .call(() => { rod.active = false; })
            .start();
    }

    /**
     * 在物理结算后更新金币坐标、角度和贴图。落槽金币仍随刚体滚动并堆积在槽内。
     * 已入瓶的金币按入瓶序号领取瓶内位置，并逐帧过渡到该位置。
     * @param flow 当前局的金币状态与刚体位置。
     * @param dt 本帧用于瓶内过渡的时间，单位为秒。
     */
    public render(flow: Q2Flow, dt: number) {
        const blend = Math.min(1, dt * 22);
        const bottleMouth = this.geometry.bottle;

        flow.coins.forEach((coin, index) => {
            const art = this.coinSprites[index];
            let point: Point = coin;
            if (coin.state === 'caught') {
                const position = bottle[coin.jarIndex];
                point = { x: bottleMouth.x + position.x - REFERENCE_BOTTLE.x, y: bottleMouth.y + position.y - REFERENCE_BOTTLE.y };
            }

            const boardX = point.x - BOARD_WIDTH / 2;
            const boardY = BOARD_HEIGHT / 2 - point.y;
            const x = this.coinOrigin.x + this.coinXAxis.x * boardX + this.coinYAxis.x * boardY;
            const y = this.coinOrigin.y + this.coinXAxis.y * boardX + this.coinYAxis.y * boardY;
            const settle = coin.state === 'caught' ? blend : 1;
            art.node.setPosition(art.node.x + (x - art.node.x) * settle, art.node.y + (y - art.node.y) * settle);
            const frame = (index * 7 + Math.floor(Math.abs(coin.angle) / 17)) % this.coinFrames.length;
            if (art.spriteFrame !== this.coinFrames[frame]) {
                art.spriteFrame = this.coinFrames[frame];
            }
            art.node.angle = coin.angle + index * 29 % 360;
            art.node.opacity = coin.state === 'caught' ? 224 : 255;
        });
    }
}
