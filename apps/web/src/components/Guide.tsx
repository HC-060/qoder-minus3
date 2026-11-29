// 操作说明 / 首访引导。明确边界：合成演示、本地推算、未接云端、无阈值不评级。
import { useEffect, useRef } from 'react';
import { useStore } from '../state/store';
import { IconClose } from './Icons';

export function Guide() {
  const { state, dispatch } = useStore();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (state.guideOpen) closeRef.current?.focus();
  }, [state.guideOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && state.guideOpen) dispatch({ type: 'set_guide', open: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.guideOpen, dispatch]);
  if (!state.guideOpen) return null;
  const close = () => dispatch({ type: 'set_guide', open: false });
  return (
    <div className="modal-backdrop" onClick={close} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="guide-title" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 id="guide-title">操作说明 · 快速开始</h2>
          <button type="button" ref={closeRef} aria-label="关闭操作说明" onClick={close}><IconClose /></button>
        </header>
        <div className="modal-body">
          <ol className="guide-steps">
            <li><b>进入与选块</b>：点顶栏「示范区」（或在地图上点到田块）；Shift+点选多块，或「框选」拖拽圈选。</li>
            <li><b>提目标</b>：在顶部输入「最多两支小队，17:10出发」→ 解析 → 检查可修正的约束 → 提交计算。</li>
            <li><b>看变化</b>：控制轨调出发/队伍/阻断/锁定；时间轴播放任务过程；研究抽屉看来源、版本与导出。</li>
          </ol>
          <h3>控制轨（始终可见，即时生效）</h3>
          <ul>
            <li>速度：时间轴播放倍速；出发：±10 分钟或直接改时间；队伍：1–2 队；阻断：选一条边（双向不可通行）。</li>
            <li>底图：遮罩强度；显示：标签/路线/格点开关；对照：选基线版本；版本：撤销/重做；导出：CSV/GeoJSON/说明。</li>
            <li>预留：移动集合点需先升契约（depot 只有 id，无坐标），本轮禁用。</li>
          </ul>
          <h3>数据与限制（请如实理解）</h3>
          <ul>
            <li>全部为<b>合成夹具</b>：田块几何、气象、时长均为契约样例；field-b/c 是本地演示几何，不代表经营边界。</li>
            <li>
              计算结果来源：
              {state.runSource === 'remote'
                ? '经 /functions/v1/app 云端网关（create_run → get_run 轮询）；无求解器最优性证明时不标 optimal。'
                : '本地演示算术，未接云端；无最优性证明，不标 optimal。'}
            </li>
            <li>无有依据阈值：<b>不做冻害风险分级</b>，温度未知时刻显示未知、不插值；“按时完成”不等于免受冻害。</li>
            <li>三田块共用同一公里级合成格点，不表示独立观测；剖面与高程缺失，不用合成数据代替。</li>
          </ul>
          <h3>键盘与窄屏</h3>
          <ul>
            <li>Tab 遍历、Enter 激活、Esc 关闭对话框/研究抽屉；地图交互有任务表按钮替代路径。</li>
            <li>窄屏：任务为底部抽屉（可收起），控制轨横向滚动。</li>
          </ul>
          <div className="modal-actions">
            <button type="button" className="primary" onClick={close}>开始使用</button>
          </div>
        </div>
      </div>
    </div>
  );
}