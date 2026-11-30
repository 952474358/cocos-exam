/**
 * 保存关卡的参考尺寸和摆放规则。Q2Board 把场景节点换算为这里使用的坐标，
 * Q2Flow 再用这些点创建 Box2D 刚体。统一以关卡左上角为原点，x 向右、y 向下。
 */

export interface Point {
    x: number;
    y: number;
}

export interface Pin {
    /** 针头的位置，用于点击判定，也是顶部横闸的碰撞起点。 */
    handle: Point;
    /** 普通拉针在容器内开始阻挡金币的位置。 */
    start: Point;
    /** 针尖的位置，即碰撞线段的另一端。 */
    end: Point;
}

/** 从场景读取的实际坐标，供渲染和物理模拟共用。 */
export interface LevelGeometry {
    pins: Pin[];
    mouth: Point;
    bottle: Point;
    /** 实体导流边的两个端点，第一个端点接漏斗左侧通道。 */
    bottleGuide: [Point, Point];
    /** 瓶口传感器的两个端点。 */
    bottleSensor: [Point, Point];
    leftWall: Point[];
    rightWall: Point[];
    pocketFloor: [Point, Point];
    pocketDividers: [Point, Point][];
    pocketSensor: [Point, Point];
}

export const BOARD_WIDTH = 360;
export const BOARD_HEIGHT = 600;
export const COIN_COUNT = 144;
export const PIN_COUNT = 11;
/** 右侧 1 号导流针在场景针数组中的下标，前面是五根左斜针。 */
export const GUIDE_PIN = 5;
/** 顶部横闸在 pins 数组中的下标。 */
export const GATE_PIN = PIN_COUNT - 1;
export const GRAVITY = 780;
const REFERENCE_MOUTH: Point = { x: 195, y: 244 };
export const REFERENCE_BOTTLE: Point = { x: 98, y: 494 };

export interface CoinSeed extends Point {
    radius: number;
}

/**
 * 根据储币口位置生成本局的金币初始坐标和半径。
 * 从靠近出口的一排开始，每一行给出 y、左边界和右边界，再用半格偏移错开相邻行。
 * 微小的位置和半径变化由金币序号决定，所以每次重开都从同一组初始条件开始。
 * @param mouth 场景中的储币口位置，整组金币按它相对参考位置的位移平移。
 * @returns 按生成顺序排列的金币数据，最多 COIN_COUNT 枚。
 */
export function initialCoins(mouth: Point): CoinSeed[] {
    const coins: CoinSeed[] = [];
    const rows = [
        [229, 182, 201], [222, 172, 207], [215, 163, 217], [208, 151, 229],
        [201, 139, 242], [194, 129, 254], [187, 119, 265], [180, 109, 275],
        [173, 104, 278], [166, 99, 284], [159, 95, 286], [152, 93, 289],
    ];
    rows.forEach(([y, left, right], row) => {
        for (let x = left + (row % 2) * 3.7; x <= right && coins.length < COIN_COUNT; x += 7.4) {
            const index = coins.length;
            coins.push({
                x: mouth.x + x - REFERENCE_MOUTH.x + (index % 5 - 2) * 0.12,
                y: mouth.y + y - REFERENCE_MOUTH.y + (index % 7 - 3) * 0.13,
                radius: 3.28 + (index * 13 % 7) * 0.055,
            });
        }
    });
    return coins;
}
