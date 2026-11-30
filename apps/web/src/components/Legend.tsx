// 图例：颜色均配文字；未排程用虚线边框纹理辅助，不只靠颜色。
export function Legend() {
  return (
    <aside className="legend" aria-label="图例">
      <h3>地图图例</h3>
      <p className="temperature-key"><span />较暖 → 较冷</p>
      <p>填色和寒潮波纹随共享格点气温变化，灰色表示温度未知。</p>
      <ul>
        <li><span className="sw sw-pending" /> 待执行</li>
        <li><span className="sw sw-active" /> 进行中</li>
        <li><span className="sw sw-done" /> 按时完成</li>
        <li><span className="sw sw-late" /> 超时完成</li>
        <li><span className="sw sw-unscheduled" /> 未排程（虚线框）</li>
        <li><span className="sw sw-locked" /> 已完成锁定 ✓</li>
        <li><span className="sw sw-unknown" /> 温度未知 ？</li>
      </ul>
      <ul>
        <li><span className="line line-team1" /> 当前方案 队1</li>
        <li><span className="line line-team2" /> 当前方案 队2</li>
        <li><span className="line line-base" /> 对照旧方案（灰虚线）</li>
        <li><span className="line line-blocked" /> 道路受阻（红虚线，演示）</li>
      </ul>
      <p>边框和标签表示作业状态。路线为班组移动示意。</p>
    </aside>
  );
}
