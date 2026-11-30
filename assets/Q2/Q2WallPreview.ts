const { ccclass, executeInEditMode, property } = cc._decorator;

/** 在场景编辑器里绘制碰撞点和连线，顺序与实际生成碰撞体时一致。 */
@ccclass
@executeInEditMode
export default class Q2WallPreview extends cc.Component {
    @property({ visible: false })
    private sensor = false;

    private graphics: cc.Graphics | null = null;
    private positions: number[] = [];

    /** 打开场景时初始化绘图。运行游戏时跳过这层辅助显示。 */
    protected onEnable() {
        if (!CC_EDITOR) {
            this.enabled = false;
            return;
        }
        this.graphics = this.getComponent(cc.Graphics);
        this.update();
    }

    /** 拖动、添加或重排碰撞点后，按新的层级顺序重画辅助线。 */
    protected update() {
        const graphics = this.graphics;
        if (!graphics) {
            return;
        }
        const points = this.node.children;
        if (this.positions.length === points.length * 2 &&
            points.every((point, index) =>
                point.x === this.positions[index * 2] && point.y === this.positions[index * 2 + 1])) {
            return;
        }

        this.positions = [];
        graphics.clear();
        if (!points.length) {
            return;
        }

        graphics.lineWidth = 2.5;
        graphics.strokeColor = this.sensor ? new cc.Color(72, 255, 113) : new cc.Color(95, 226, 255);
        graphics.moveTo(points[0].x, points[0].y);
        for (const point of points) {
            this.positions.push(point.x, point.y);
        }
        for (const point of points.slice(1)) {
            graphics.lineTo(point.x, point.y);
        }
        if (points.length > 1) {
            graphics.stroke();
        }

        graphics.fillColor = this.sensor ? new cc.Color(94, 255, 136) : new cc.Color(255, 232, 141);
        for (const point of points) {
            graphics.circle(point.x, point.y, 4.5);
        }
        graphics.fill();
    }

    /** 禁用组件时清空图形，下次启用后从场景点位重新绘制。 */
    protected onDisable() {
        this.graphics?.clear();
        this.graphics = null;
        this.positions = [];
    }
}
