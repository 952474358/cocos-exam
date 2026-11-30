/**
 * Q2 的主流程
 * 1. start 读取 Q2.fire 的节点引用。Q2Board 把美术节点和标记转换成关卡几何。
 * 2. restart 用这些几何数据创建 Q2Flow。金币圆形刚体、拉针、墙壁和接收区由 Box2D 管理。
 * 3. 玩家点击针头时，handlePull 先让 Q2Flow 移除碰撞，再让 Q2Board 播放拔针动画。
 * 4. update 读取刚体位置和碰撞结果，由 Q2Board 更新画面，再刷新计数和通关或死局提示。
 * 5. 重开会销毁旧关卡的物理节点并恢复画面。离开场景时还会恢复原来的物理管理器设置。
 */
import Q2Board from './Q2Board';
import Q2Flow from './Q2Flow';
import { BOARD_HEIGHT, BOARD_WIDTH, COIN_COUNT, GRAVITY, PIN_COUNT } from './Q2Level';

const { ccclass, property } = cc._decorator;
const GOLD = new cc.Color(251, 194, 104);
const MUTED = new cc.Color(188, 179, 184);
const LOSS = new cc.Color(253, 154, 134);
const DESIGN_WIDTH = 960;
const DESIGN_BOARD_SCALE = 608 / BOARD_HEIGHT;

/**
 * 记录节点在编辑器中的布局，供横竖屏重排时保留手工微调。
 * @param node 要重排的界面节点
 * @param anchorX 设计尺寸下的默认横向位置
 * @param anchorY 设计尺寸下的默认纵向位置
 * @returns 节点引用、相对于默认位置的偏移、原始缩放和宽度
 */
function captureLayout(node: cc.Node, anchorX: number, anchorY: number) {
    return {
        node, offsetX: node.x - anchorX, offsetY: node.y - anchorY,
        scaleX: node.scaleX, scaleY: node.scaleY, width: node.width,
    };
}

@ccclass
export default class Q2 extends cc.Component {
    @property(cc.Node)
    private boardNode: cc.Node | null = null;

    @property([cc.Node])
    private pinNodes: cc.Node[] = [];

    @property([cc.Node])
    private pinStarts: cc.Node[] = [];

    @property([cc.Node])
    private pinEnds: cc.Node[] = [];

    @property(cc.Node)
    private coinLayer: cc.Node | null = null;

    @property(cc.Node)
    private reservoirNode: cc.Node | null = null;

    @property(cc.Node)
    private bottleNode: cc.Node | null = null;

    @property(cc.Node)
    private bottleGuidePoints: cc.Node | null = null;

    @property(cc.Node)
    private bottleSensorPoints: cc.Node | null = null;

    @property(cc.Node)
    private pocketFloorPoints: cc.Node | null = null;

    @property(cc.Node)
    private pocketDividers: cc.Node | null = null;

    @property(cc.Node)
    private pocketSensorPoints: cc.Node | null = null;

    @property(cc.Node)
    private leftWallPoints: cc.Node | null = null;

    @property(cc.Node)
    private rightWallPoints: cc.Node | null = null;

    @property([cc.SpriteFrame])
    private coinFrames: cc.SpriteFrame[] = [];

    @property(cc.Label)
    private title: cc.Label | null = null;

    @property(cc.Label)
    private instructions: cc.Label | null = null;

    @property(cc.Label)
    private counter: cc.Label | null = null;

    @property(cc.Label)
    private status: cc.Label | null = null;

    @property(cc.Label)
    private resultFloat: cc.Label | null = null;

    @property(cc.Node)
    private restartButton: cc.Node | null = null;

    private flow: Q2Flow | null = null;
    private board: Q2Board | null = null;
    private placements: ReturnType<typeof captureLayout>[] = [];
    private restorePhysics: (() => void) | null = null;
    private resultFloatStartY = 0;
    private resultFloatShown = false;

    /**
     * Cocos 的首次运行入口。检查序列化引用，初始化画面和输入，最后开启物理并创建首局。
     * pinNodes、pinStarts、pinEnds 按五根左斜针、五根右斜针、顶部横针的顺序排列。
     */
    protected start() {
        const { boardNode, coinLayer, reservoirNode, bottleNode, bottleGuidePoints, bottleSensorPoints,
            leftWallPoints, rightWallPoints, pocketFloorPoints, pocketDividers, pocketSensorPoints,
            title, instructions, counter, status, resultFloat, restartButton, pinNodes, pinStarts, pinEnds, coinFrames } = this;

        if (!boardNode || !coinLayer || !reservoirNode || !bottleNode ||
            !pocketFloorPoints || pocketFloorPoints.children.length !== 2 ||
            !pocketDividers || pocketDividers.children.some(divider => divider.children.length !== 2) ||
            !pocketSensorPoints || pocketSensorPoints.children.length !== 2 ||
            !bottleGuidePoints || bottleGuidePoints.children.length !== 2 ||
            !bottleSensorPoints || bottleSensorPoints.children.length !== 2 ||
            !leftWallPoints || leftWallPoints.children.length < 2 ||
            !rightWallPoints || rightWallPoints.children.length < 2 ||
            !title || !instructions || !counter || !status || !resultFloat || !restartButton ||
            [pinNodes, pinStarts, pinEnds].some(nodes => nodes.length !== PIN_COUNT || nodes.some(node => !node)) ||
            !coinFrames.length || coinFrames.some(frame => !frame)) {
            cc.error('Q2 场景的节点或金币素材引用不完整。');
            return;
        }

        // 开局创建金币显示节点，金币生成点只提供初始摆放坐标。
        this.board = new Q2Board(boardNode, {
            pins: pinNodes, pinStarts, pinEnds, coinLayer, reservoir: reservoirNode, bottle: bottleNode,
            leftWallPoints, rightWallPoints, bottleGuidePoints, bottleSensorPoints,
            pocketFloorPoints, pocketDividers, pocketSensorPoints,
        }, coinFrames);
        boardNode.on(cc.Node.EventType.TOUCH_END, this.handlePull, this);
        boardNode.on(cc.Node.EventType.MOUSE_MOVE, this.handleHover, this);
        boardNode.on(cc.Node.EventType.MOUSE_LEAVE, this.clearHover, this);

        const left = -DESIGN_WIDTH * 0.235;
        this.resultFloatStartY = resultFloat.node.y;
        this.placements = [
            captureLayout(boardNode, DESIGN_WIDTH * 0.17, 0),
            captureLayout(title.node, left, 114),
            captureLayout(instructions.node, left, 68),
            captureLayout(counter.node, left, 0),
            captureLayout(status.node, left, -46),
            captureLayout(restartButton, left, -107),
        ];

        this.node.on(cc.Node.EventType.SIZE_CHANGED, this.layout, this);
        this.layout();
        this.enablePhysics();
        this.restart();
    }

    /**
     * 每帧同步物理状态、金币画面和进度提示。Box2D 由 Cocos 的物理管理器推进。
     * @param dt 帧间隔，单位为秒。渲染时限制其上限，减少长帧对入瓶过渡的影响。
     */
    protected update(dt: number) {
        if (!this.board || !this.flow) {
            return;
        }

        this.flow.sync();
        this.board.render(this.flow, Math.min(dt, 0.08));
        this.updateHud();
    }

    /** 场景组件销毁时解绑尺寸监听、移除当前局的刚体，并恢复进入前的物理管理器设置。 */
    protected onDestroy() {
        this.node.off(cc.Node.EventType.SIZE_CHANGED, this.layout, this);
        if (this.resultFloat) {
            cc.Tween.stopAllByTarget(this.resultFloat.node);
        }
        this.flow?.dispose();
        this.restorePhysics?.();
    }

    /** 开启 Box2D，设置向下重力和 120 Hz 固定步长，并保存离开场景时要恢复的设置。 */
    private enablePhysics() {
        const manager = cc.director.getPhysicsManager();
        const { enabled, enabledAccumulator } = manager;
        const previousStep = cc.PhysicsManager.FIXED_TIME_STEP;
        manager.enabled = true;
        const previousGravity = manager.gravity;
        manager.enabledAccumulator = true;
        cc.PhysicsManager.FIXED_TIME_STEP = 1 / 120;
        manager.gravity = cc.v2(0, -GRAVITY);
        this.restorePhysics = () => {
            manager.gravity = previousGravity;
            cc.PhysicsManager.FIXED_TIME_STEP = previousStep;
            manager.enabledAccumulator = enabledAccumulator;
            manager.enabled = enabled;
        };
    }

    /**
     * 根据触摸结束位置找出最近的可拔针头。物理层接受拔针后，才开始播放对应动画。
     * @param event Cocos 传入的触摸结束事件
     */
    private handlePull(event: cc.Event.EventTouch) {
        if (!this.board || !this.flow || this.flow.result !== 'playing') {
            return;
        }

        const pin = this.board.pinAt(event.getLocation(), this.flow.pins);
        if (this.flow.pull(pin)) {
            this.board.pull(pin);
            this.updateHud();
        }
    }

    /**
     * 更新鼠标当前指向的可拔针头高亮。
     * @param event Cocos 传入的鼠标移动事件
     */
    private handleHover(event: cc.Event.EventMouse) {
        if (this.board && this.flow?.result === 'playing') {
            this.board.hover(this.board.pinAt(event.getLocation(), this.flow.pins));
        }
    }

    /** 鼠标离开关卡画面时清除针头高亮。 */
    private clearHover() {
        this.board?.hover(-1);
    }

    /**
     * 供初始化和「重新开始」按钮调用。先清理旧局，再按原始几何重建全套刚体，
     * 最后复位拉针动画、金币显示、计数和结果提示。
     */
    public restart() {
        if (!this.board) {
            return;
        }
        this.resultFloatShown = false;
        if (this.resultFloat) {
            const labelNode = this.resultFloat.node;
            cc.Tween.stopAllByTarget(labelNode);
            labelNode.active = false;
        }
        this.flow?.dispose();
        this.flow = new Q2Flow(this.board.geometry, this.node.parent);
        this.board.reset();
        this.board.render(this.flow, 1);
        this.updateHud();
    }

    /** 把物理层的入瓶数、胜负结果和暂时受阻状态映射成玩家可见的文字与颜色。 */
    private updateHud() {
        if (!this.flow || !this.counter || !this.status) {
            return;
        }
        const { caught, result, loss, hasBlockedCoins } = this.flow;
        this.counter.string = `金币 ${caught} / ${COIN_COUNT}`;
        if (result !== 'playing' && !this.resultFloatShown) {
            this.showResultFloat(result);
        }

        if (result === 'won') {
            this.status.string = '过关！全部金币已入瓶';
            this.status.node.color = GOLD;
        } else if (result === 'lost') {
            if (loss === 'guide-removed-early') {
                this.status.string = '死局 · 右侧 1 号导流针被提前拔掉了';
            } else {
                this.status.string = loss === 'pocket' ? '死局 · 有金币掉进了封底槽' : '死局 · 有金币已无法到达瓶口';
            }
            this.status.node.color = LOSS;
        } else {
            this.status.string = hasBlockedCoins ? '金币被挡住了，继续拔针疏通。' : '';
            this.status.node.color = MUTED;
        }
    }

    /** 每局首次结算时，从场景设定的中央位置播放一次胜负飘字。 */
    private showResultFloat(result: 'won' | 'lost') {
        const label = this.resultFloat;
        if (!label) {
            return;
        }
        this.resultFloatShown = true;
        const node = label.node;
        label.string = result === 'won' ? '通关' : '死局';
        node.color = result === 'won' ? GOLD : LOSS;
        node.y = this.resultFloatStartY;
        node.opacity = 255;
        node.active = true;
        cc.tween(node)
            .to(0.55, { y: this.resultFloatStartY + 14 }, { easing: 'quadOut' })
            .to(0.4, { y: this.resultFloatStartY + 58, opacity: 0 }, { easing: 'quadIn' })
            .call(() => { node.active = false; })
            .start();
    }

    /**
     * 根据画布宽高比选择紧凑布局或宽屏布局，重新摆放关卡、标题、进度与按钮。
     * 新位置叠加编辑器里保存的微调，缩放只作用于画面节点，物理场用独立坐标。
     */
    private layout() {
        const { width, height } = this.node.getContentSize();
        const compact = width / height < 1.35;
        const left = -width * 0.235;
        const top = height / 2;
        const boardScale = compact ? Math.min((width - 22) / BOARD_WIDTH, (height - 164) / BOARD_HEIGHT)
            : Math.min((width - 338) / BOARD_WIDTH, (height - 32) / BOARD_HEIGHT, 1.18);

        const targets = compact ? [
            [0, -1, boardScale / DESIGN_BOARD_SCALE],
            [0, top - 31, 32 / 46], [0, top - 65, 1],
            [-width * 0.22, -top + 60, 19 / 25], [0, -top + 25, 1], [width * 0.22, -top + 60, 1],
        ] : [
            [width * 0.17, 0, boardScale / DESIGN_BOARD_SCALE],
            [left, 114, 1], [left, 68, 1], [left, 0, 1], [left, -46, 1], [left, -107, 1],
        ];

        // targets 和 placements 按同一顺序排列。说明和状态文本会限制在可用宽度内。
        this.placements.forEach(({ node, offsetX, offsetY, scaleX, scaleY, width: authoredWidth }, index) => {
            const [x, y, scale] = targets[index];
            node.setPosition(x + offsetX, y + offsetY);
            node.scaleX = scaleX * scale;
            node.scaleY = scaleY * scale;
            if (node === this.instructions?.node || node === this.status?.node) {
                node.width = Math.min(authoredWidth, width - 18);
            }
        });
    }
}
