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
          <h2 id="guide-title">怎么体验零下三度</h2>
          <button type="button" ref={closeRef} aria-label="关闭操作说明" onClick={close}><IconClose /></button>
        </header>
        <div className="modal-body">
          <ol className="guide-steps">
            <li>打开<strong>杭州演练</strong>，点击底部「播放」。右下角附图展示冷锋南下全程，主图保留当前视野，并显示冷锋扫过样区、格点气温和作业进度。</li>
            <li>用底部的<strong>队伍加一</strong>对照两队结果，在任务表查看新增安排、完工时间和截止余量。</li>
            <li>在杭州打开<strong>云端计算</strong>可运行固定样例。地图上方可以输入目标，底部控制轨可调整参数和存取场景。</li>
            <li>打开<strong>豫东回放</strong>，查看历史气温和推断田块。来源与导出在「研究」。</li>
            <li>打开<strong>自选田块</strong>，在卫星影像上沿田边标点并完成绘制。可以查询格点预报，也可以手动设定到达时间。</li>
          </ol>
          <p>区域路径与用时为合成情景。案例地图呈现各自的格点气温，班组、工时和作业路线为演示设定。</p>
          <div className="modal-actions">
            <button type="button" className="primary" onClick={close}>开始使用</button>
          </div>
        </div>
      </div>
    </div>
  );
}
