// 场景保存 / 打开 / 删除（本地浏览器存储）。打开会替换当前会话，已保存场景不受影响。
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { IconClose, IconSave } from './Icons';

export function SceneManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, dispatch, current } = useStore();
  const [name, setName] = useState('');
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const saved = state.savedScenes.filter((item) => item.snapshot.scene.scene_id === current.scene.scene_id);
  const save = () => {
    dispatch({ type: 'save_scene', name: name || `r${current.scene.revision} ${current.label}` });
    setName('');
  };
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="scene-title" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 id="scene-title">场景保存与重开</h2>
          <button type="button" aria-label="关闭场景对话框" onClick={onClose}><IconClose /></button>
        </header>
        <div className="modal-body">
          <p className="demo-note">
            当前：{current.scene.scene_id} · r{current.scene.revision} · {current.label}。保存的是该版本的完整快照（Scene/Result/Run/Artifact）。
            数据存于本浏览器 localStorage，未上传服务器。
          </p>
          <div className="save-row">
            <input
              type="text"
              value={name}
              placeholder={`命名，如「两队 17:10 方案」`}
              aria-label="场景名称"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
            />
            <button type="button" className="primary" onClick={save}><IconSave />保存当前版本</button>
          </div>
          <h3>已保存的杭州方案（{saved.length}）</h3>
          {saved.length === 0 ? (
            <p className="demo-note">暂无。保存后可在此重新打开。</p>
          ) : (
            <ul className="saved-list">
              {saved.map((s) => (
                <li key={s.id}>
                  <div>
                    <b>{s.name}</b>
                    <div className="sub mono">
                      {s.snapshot.scene.scene_id} · r{s.snapshot.scene.revision} · {s.savedAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                  <div className="saved-actions">
                    <button
                      type="button"
                      onClick={() => { dispatch({ type: 'open_saved', id: s.id }); onClose(); }}
                      title="打开将替换当前会话（已保存的场景不受影响）"
                    >
                      打开
                    </button>
                    <button type="button" onClick={() => dispatch({ type: 'delete_saved', id: s.id })}>删除</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="demo-note">打开会替换当前会话的版本链；未保存的当前改动将丢失。真实保存场景需 C 的版本服务，本轮为本地演示。</p>
        </div>
      </div>
    </div>
  );
}
