/**
 * 管理一局的 Box2D 刚体和胜负规则。初始化时创建容器、拉针与金币，拔针时移除对应阻挡。
 * 传感器接触回调先记录金币去向，sync 再处理入瓶、落槽、出界和停滞，并把结果交给画面层。
 */
import {
    BOARD_HEIGHT, BOARD_WIDTH, COIN_COUNT, GATE_PIN, GUIDE_PIN, initialCoins, LevelGeometry, Point,
} from './Q2Level';

type CoinState = 'rolling' | 'caught' | 'pocket' | 'outside';
type Result = 'playing' | 'won' | 'lost';
type LossReason = 'guide-removed-early' | 'pocket' | 'outside' | 'stalled';
type Receiver = 'caught' | 'pocket';

export interface Coin extends Point {
    state: CoinState;
    angle: number;
    body: cc.RigidBody;
    radius: number;
    /** 入瓶顺序，用于安排瓶内显示位置。入瓶前为 -1。 */
    jarIndex: number;
}

const PIN_THICKNESS = 6;
const WALL_THICKNESS = 8;
const OUTER_MARGIN = 24;

@cc._decorator.ccclass
class CoinReceiver extends cc.Component {
    public accept: ((node: cc.Node) => void) | null = null;

    /**
     * Cocos 在传感器与另一碰撞体开始接触时调用。
     * 把对方节点交给创建传感器时绑定的处理器，由它查找对应的金币。
     */
    public onBeginContact(_contact: cc.PhysicsContact, _sensor: cc.PhysicsCollider, other: cc.PhysicsCollider) {
        this.accept?.(other.node);
    }
}

/**
 * 返回 point 到 start 和 end 之间线段的最短距离，用于检查休眠金币是否靠近剩余拉针。
 * 投影超出线段时取最近的端点，两个端点重合时直接量到该点。
 */
function distanceToSegment(point: Point, start: Point, end: Point): number {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared ? Math.max(0, Math.min(1,
        ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared)) : 0;
    return Math.hypot(point.x - start.x - fraction * dx, point.y - start.y - fraction * dy);
}

export default class Q2Flow {
    public readonly coins: Coin[] = [];
    public readonly pins: boolean[];
    public result: Result = 'playing';
    public caught = 0;
    public hasBlockedCoins = false;
    public loss: LossReason | null = null;
    private readonly root: cc.Node;
    private readonly pinBodies: cc.Node[];
    private readonly byNode = new Map<cc.Node, Coin>();
    // 保存一次同步间隔内每枚金币的第一个传感器事件，等物理回调结束后统一修改刚体。
    private readonly pending = new Map<Coin, Receiver>();

    /**
     * 按场景几何创建容器碰撞体、两个收集传感器、拉针和金币。
     * @param geometry 从 Q2Board 读取的关卡坐标。
     * @param parent 物理节点的场景父节点，独立于自适应缩放的关卡画面。
     */
    constructor(private readonly geometry: LevelGeometry, parent: cc.Node) {
        this.pins = geometry.pins.map(() => true);
        // 保持物理坐标独立，横竖屏重排时只改变画面，不拉伸正在碰撞的刚体。
        this.root = new cc.Node('Q2 物理场');
        this.root.parent = parent;
        this.buildContainer();
        this.pinBodies = geometry.pins.map((pin, index) =>
            this.makeSegment('静态拉针', index === GATE_PIN ? pin.handle : pin.start, pin.end, PIN_THICKNESS));
        this.buildCoins();
    }

    /**
     * 重开或离开场景时清理本局。先停用物理根节点，使旧刚体立即退出模拟，
     * 再销毁节点并清空节点与金币的映射及等待处理的接触事件。
     */
    public dispose() {
        if (cc.isValid(this.root, true)) {
            this.root.active = false;
            this.root.destroy();
        }
        this.pending.clear();
        this.byNode.clear();
    }

    /**
     * 尝试拔出指定拉针。成功时更新可用状态，并立即停用场景中的物理阻挡。
     * 放币横针还在时，拔掉右侧 1 号导流针立即判定死局。
     * @param index 拉针在关卡数据中的下标。
     * @returns 本次是否成功拔针。无效下标、重复点击或已结束的对局返回 false。
     */
    public pull(index: number): boolean {
        if (this.result !== 'playing' || !this.pins[index]) {
            return false;
        }
        this.pins[index] = false;
        this.pinBodies[index].active = false;
        if (index === GUIDE_PIN && this.pins[GATE_PIN]) {
            this.fail('guide-removed-early');
        }
        return true;
    }

    /**
     * 每帧更新金币的位置和角度，然后结算收集、落槽和出界。
     * 入瓶金币获得显示序号并停用刚体。落槽后判负，金币继续在实体底板和隔板之间滚动。
     * 横闸下方有休眠金币时记录受阻提示。若剩余金币全部休眠，且附近没有可拔的针，则判定失败。
     */
    public sync() {
        this.hasBlockedCoins = false;
        let allStopped = true;
        for (const coin of this.coins) {
            if (coin.state === 'caught' || coin.state === 'outside') {
                continue;
            }

            const node = coin.body.node;
            coin.x = node.x;
            coin.y = -node.y;
            coin.angle = node.angle;
            // 在这里消费接触事件，避免在 Box2D 的接触回调里直接停用刚体。
            const receiver = this.pending.get(coin);
            if (receiver === 'caught') {
                coin.state = 'caught';
                coin.jarIndex = this.caught++;
                node.active = false;
                continue;
            }
            if (receiver === 'pocket') {
                coin.state = 'pocket';
                this.fail('pocket');
            }
            if (coin.x < -OUTER_MARGIN || coin.x > BOARD_WIDTH + OUTER_MARGIN || coin.y > BOARD_HEIGHT + OUTER_MARGIN) {
                coin.state = 'outside';
                node.active = false;
                this.fail('outside');
            } else if (coin.body.awake) {
                allStopped = false;
            } else if (!this.pins[GATE_PIN] && coin.y > this.geometry.mouth.y + 16) {
                // 横闸下方有休眠金币，提示玩家检查后续导流针。
                this.hasBlockedCoins = true;
            }
        }
        this.pending.clear();

        if (this.result === 'playing' && this.caught === COIN_COUNT) {
            this.result = 'won';
        } else if (this.result === 'playing' && allStopped && !this.anyCoinTouchesPin()) {
            // 剩余金币都已休眠，且附近没有可移除的拉针，按无法继续流动结算。
            this.fail('stalled');
        }
    }

    /**
     * 检查是否有尚未结算的金币靠近仍可拔的针。
     * 距离阈值包含金币半径、针厚和额外余量，用于保守判断拔针是否仍可能影响局面。
     */
    private anyCoinTouchesPin(): boolean {
        return this.coins.some(coin => coin.state === 'rolling' && this.geometry.pins.some((pin, index) =>
            this.pins[index] && distanceToSegment(coin, index === GATE_PIN ? pin.handle : pin.start, pin.end)
                <= coin.radius + PIN_THICKNESS + 1));
    }

    /** 把进行中的对局标为失败，并保留首次失败的原因供界面显示。 */
    private fail(reason: LossReason) {
        if (this.result === 'playing') {
            this.result = 'lost';
            this.loss = reason;
        }
    }

    /**
     * 按场景点位创建漏斗侧壁、瓶口导流边和封底槽的实体底板与隔板。
     * 最后在瓶口与右侧槽底布置传感器，分别报告成功入瓶和落入错误出口。
     */
    private buildContainer() {
        const { leftWall, rightWall, pocketFloor, pocketDividers, pocketSensor, bottleGuide, bottleSensor } = this.geometry;
        [leftWall, rightWall].forEach(wall => {
            for (let index = 1; index < wall.length; index++) {
                this.makeSegment('漏斗侧壁', wall[index - 1], wall[index], WALL_THICKNESS);
            }
        });
        const left = leftWall[leftWall.length - 1];
        this.makeSegment('左侧落币通道', left, bottleGuide[0], WALL_THICKNESS);
        this.makeSegment('瓶口导向边', bottleGuide[0], bottleGuide[1], WALL_THICKNESS);

        this.makeSegment('封底槽底板', pocketFloor[0], pocketFloor[1], WALL_THICKNESS);
        pocketDividers.forEach(([start, end]) => {
            this.makeSegment('封底槽隔板', start, end, PIN_THICKNESS);
        });

        this.makeSegment('瓶口收集区', bottleSensor[0], bottleSensor[1], 3, 'caught');
        this.makeSegment('封底槽收集区', pocketSensor[0], pocketSensor[1], 14, 'pocket');
    }

    /**
     * 用初始位置和半径为每枚金币创建动态刚体与圆形碰撞体，设置阻尼、摩擦和弹性。
     * 先登记节点和金币数据的对应关系，再激活刚体，让接触事件能查到它。
     */
    private buildCoins() {
        initialCoins(this.geometry.mouth).forEach(seed => {
            const node = this.makeBody('金币刚体', seed);
            const body = node.addComponent(cc.RigidBody);
            body.type = cc.RigidBodyType.Dynamic;
            body.linearDamping = 0.32;
            body.angularDamping = 0.68;

            const collider = node.addComponent(cc.PhysicsCircleCollider);
            collider.radius = seed.radius;
            collider.density = 1;
            collider.friction = 0.21;
            collider.restitution = 0.025;

            const coin: Coin = { ...seed, body, state: 'rolling', angle: 0, jarIndex: -1 };
            this.coins.push(coin);
            this.byNode.set(node, coin);
            node.active = true;
        });
    }

    /**
     * 创建暂未激活的物理节点，并把关卡的 y 向下坐标转换为 Cocos 的 y 向上坐标。
     * 调用方配置完刚体和碰撞体后再激活节点。
     */
    private makeBody(name: string, point: Point): cc.Node {
        const node = new cc.Node(name);
        node.active = false;
        node.parent = this.root;
        node.setPosition(point.x, -point.y);
        return node;
    }

    /**
     * 在线段中点放置静态矩形碰撞体，按照两端点的方向旋转。
     * 矩形在两端各多伸出一点，让相邻墙段重叠，减小连接处的缝隙。
     * @param name 物理节点的显示名称。
     * @param start 线段起点，使用关卡坐标。
     * @param end 线段终点，使用关卡坐标。
     * @param width 矩形的厚度。
     * @param receiver 可选的收集类型。指定后成为传感器，金币可以穿过并触发接触事件。
     * @returns 已配置并激活的物理节点。
     */
    private makeSegment(name: string, start: Point, end: Point, width: number, receiver?: Receiver): cc.Node {
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const node = this.makeBody(name, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 });
        node.angle = Math.atan2(-dy, dx) * 180 / Math.PI;
        const body = node.addComponent(cc.RigidBody);
        body.type = cc.RigidBodyType.Static;

        const collider = node.addComponent(cc.PhysicsBoxCollider);
        collider.size = cc.size(Math.hypot(dx, dy) + width / 2, width);
        collider.friction = 0.18;
        collider.restitution = 0.025;
        if (receiver) {
            collider.sensor = true;
            body.enabledContactListener = true;
            node.addComponent(CoinReceiver).accept = other => {
                const coin = this.byNode.get(other);
                if (coin?.state === 'rolling' && !this.pending.has(coin)) {
                    this.pending.set(coin, receiver);
                }
            };
        }
        node.active = true;
        return node;
    }
}
