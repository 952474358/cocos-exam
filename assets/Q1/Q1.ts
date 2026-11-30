/**
界面上有三个输入框，分别对应 X,Y,Z 的值，请实现 {@link Q1.onGenerateBtnClick} 函数，生成一个 10 × 10 的可控随机矩阵，并显示到界面上，矩阵要求如下：
1. {@link COLORS} 中预定义了 5 种颜色
2. 每个点可选 5 种颜色中的 1 种
3. 按照从左到右，从上到下的顺序，依次为每个点生成颜色，(0, 0)为左上⻆点，(9, 9)为右下⻆点，(0, 9)为右上⻆点
4. 点(0, 0)随机在 5 种颜色中选取
5. 其他各点的颜色计算规则如下，设目标点坐标为(m, n）：
    a. (m, n - 1)所属颜色的概率为基准概率加 X%
    b. (m - 1, n)所属颜色的概率为基准概率加 Y%
    c. 如果(m, n - 1)和(m - 1, n)同色，则该颜色的概率为基准概率加 Z%
    d. 其他颜色平分剩下的概率
*/

const {ccclass, property} = cc._decorator;

const COLORS = [
    cc.Color.RED,
    cc.Color.GREEN,
    cc.Color.BLUE,
    cc.Color.YELLOW,
    cc.Color.ORANGE,
];

const GRID_SIZE = 10;
// 格子中心之间的距离
const GRID_ITEM_SIZE = 60;
const BASE_PROBABILITY = 100 / COLORS.length;

/**
 * Q1 的入口是场景里绑定的「生成」按钮。先校验三个概率增量，再按行填充矩阵。
 * 每个格子只读取已生成的左格和上格。抽出的颜色索引同时用于后续计算和节点着色。
 */
@ccclass
export default class Q1 extends cc.Component {

    @property(cc.EditBox)
    private xEditBox: cc.EditBox | null = null;

    @property(cc.EditBox)
    private yEditBox: cc.EditBox | null = null;

    @property(cc.EditBox)
    private zEditBox: cc.EditBox | null = null;

    @property(cc.Node)
    private gridRootNode: cc.Node | null = null;

    @property(cc.Prefab)
    private gridItemPrefab: cc.Prefab | null = null;

    private cells: cc.Node[] = [];
    private errorLabel: cc.Label | null = null;

    /** Cocos 在组件首次运行时调用。为已绑定的输入框显示默认值说明。 */
    protected start() {
        for (const editBox of [this.xEditBox, this.yEditBox, this.zEditBox]) {
            if (editBox) {
                editBox.placeholder = '留空按 0';
            }
        }
    }

    /**
     * 处理「生成」按钮。校验通过后，从左上角开始逐行抽色并刷新 10×10 矩阵。
     * 输入有误时保留上一次结果。第一次生成时实例化格子，之后复用这些节点。
     */
    public onGenerateBtnClick() {
        const {xEditBox, yEditBox, zEditBox, gridRootNode, gridItemPrefab} = this;
        if (!xEditBox || !yEditBox || !zEditBox || !gridRootNode || !gridItemPrefab) {
            cc.error('Q1 场景缺少输入框、格子容器或格子预制体的引用。');
            return;
        }

        const [x, y, z] = [xEditBox, yEditBox, zEditBox].map(editBox => this.readOffset(editBox.string));
        if (![x, y, z].every(Number.isFinite)) {
            this.showInputError('X、Y、Z 请输入数字。');
            return;
        }

        // 每个增量加上 20 的基准值后，概率必须落在 0 到 100 之间。
        const minOffset = -BASE_PROBABILITY;
        const maxOffset = 100 - BASE_PROBABILITY;
        if ([x, y, z].some(value => value < minOffset || value > maxOffset)) {
            this.showInputError(`X、Y、Z 需在 ${minOffset} 到 ${maxOffset} 之间。`);
            return;
        }

        // 左、上不同色时会同时分配两份基准概率，因此 X + Y 的上限是 60。
        const maxCombinedOffset = 100 - 2 * BASE_PROBABILITY;
        if (x + y > maxCombinedOffset + 1e-9) {
            this.showInputError(`X + Y 不能大于 ${maxCombinedOffset}。`);
            return;
        }

        this.showInputError('');
        // 从容器锚点换算左上格的中心。列号增大时向右，行号增大时向下。
        const originX = -gridRootNode.width * gridRootNode.anchorX + GRID_ITEM_SIZE / 2;
        const originY = gridRootNode.height * (1 - gridRootNode.anchorY) - GRID_ITEM_SIZE / 2;
        const matrix: number[][] = [];

        for (let row = 0; row < GRID_SIZE; row++) {
            const rowColors: number[] = [];
            const aboveRow = matrix[row - 1];
            matrix.push(rowColors);

            for (let column = 0; column < GRID_SIZE; column++) {
                const color = this.pickColor(rowColors[column - 1], aboveRow?.[column], x, y, z);
                rowColors.push(color);

                const index = row * GRID_SIZE + column;
                let cell = this.cells[index];
                if (!cell) {
                    cell = cc.instantiate(gridItemPrefab);
                    cell.setPosition(originX + column * GRID_ITEM_SIZE, originY - row * GRID_ITEM_SIZE);
                    cell.parent = gridRootNode;
                    this.cells[index] = cell;
                }
                cell.color = COLORS[color];
            }
        }
    }

    /**
     * 解析输入框文本。空白按 0 处理，接受带正负号的十进制数字。
     * @param input 输入框原始文本
     * @returns 概率增量，单位为百分点。格式无效时返回 NaN，由按钮入口提示。
     */
    private readOffset(input: string): number {
        const text = input.trim();
        if (text === '') {
            return 0;
        }
        return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
    }

    /**
     * 先分配邻居颜色的权重，再由其他颜色平分余量，最后用一个随机数抽取颜色。
     * 左上角没有邻居，五种颜色各占 20%。首行或首列只有一个邻居，只用对应的增量。
     * @param left 左格的颜色索引。首列为 undefined。
     * @param above 上格的颜色索引。首行为 undefined。
     * @param x 左邻居颜色的概率增量
     * @param y 上邻居颜色的概率增量
     * @param z 两个邻居同色时，这一种颜色的概率增量
     * @returns COLORS 中的颜色索引
     */
    private pickColor(left: number | undefined, above: number | undefined, x: number, y: number, z: number): number {
        const neighborWeights = new Map<number, number>();
        if (left !== undefined && left === above) {
            neighborWeights.set(left, BASE_PROBABILITY + z);
        } else {
            if (left !== undefined) {
                neighborWeights.set(left, BASE_PROBABILITY + x);
            }
            if (above !== undefined) {
                neighborWeights.set(above, BASE_PROBABILITY + y);
            }
        }

        let remaining = 100;
        for (const weight of neighborWeights.values()) {
            remaining -= weight;
        }
        const otherWeight = Math.max(0, remaining) / (COLORS.length - neighborWeights.size);

        // 按颜色顺序划分 [0, 100) 区间，随机数落在哪一段就选对应颜色。
        let roll = Math.random() * 100;
        let lastPossibleColor = 0;
        for (let color = 0; color < COLORS.length; color++) {
            const weight = neighborWeights.get(color) ?? otherWeight;
            if (roll < weight) {
                return color;
            }
            if (weight > 0) {
                lastPossibleColor = color;
            }
            roll -= weight;
        }
        // 浮点误差使随机值落到区间末尾时，仍只返回有概率的颜色。
        return lastPossibleColor;
    }

    /**
     * 在输入区下方显示校验提示。首次需要提示时创建 Label，之后复用它。
     * @param message 要显示的提示。传入空字符串时清除提示。
     */
    private showInputError(message: string) {
        if (message && !this.errorLabel) {
            const controls = this.node.getChildByName('ParamRoot');
            if (!controls) {
                cc.warn(message);
                return;
            }

            const labelNode = new cc.Node('InputError');
            labelNode.parent = this.node;
            labelNode.setPosition(controls.x, controls.y - controls.height / 2 - 37);
            labelNode.color = new cc.Color(255, 177, 156);

            this.errorLabel = labelNode.addComponent(cc.Label);
            this.errorLabel.fontSize = 16;
            this.errorLabel.lineHeight = 23;
            this.errorLabel.overflow = cc.Label.Overflow.CLAMP;
            this.errorLabel.horizontalAlign = cc.Label.HorizontalAlign.CENTER;
            labelNode.setContentSize(controls.width, 54);
        }
        if (this.errorLabel) {
            this.errorLabel.string = message;
        }
    }
}
