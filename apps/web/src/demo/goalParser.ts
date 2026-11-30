// 目标解析：本地演示规则（确定性正则），不是云端 Agent 理解。
// 解析结果产生 GoalProposal（07 §4，UI 内部对象），约束可被用户修正后再提交。
import type { GoalProposal } from '../contracts/types';

const CN_NUM: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function toNum(s: string): number | null {
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (s in CN_NUM) return CN_NUM[s];
  return null;
}

export function parseGoal(
  text: string,
  selectedFieldIds: string[],
  sceneDate: string,
): GoalProposal {
  const proposal: GoalProposal = {
    goal_type: 'plan_preparation',
    selected_field_ids: selectedFieldIds,
    constraints: {},
    priority_field_ids: [],
    assumptions: ['目标解析为本地演示规则（确定性正则），非云端 Agent 理解。'],
    changes: [],
    needs_clarification: [],
  };

  const teamMatch = text.match(
    /(?:最多|不超过|至多)\s*([0-9]+|[一二两三四五六七八九十]+)\s*(?:支|个)?\s*(?:小队|队伍|队|组)/,
  );
  if (teamMatch) {
    const n = toNum(teamMatch[1]);
    if (n === null || n < 1) {
      proposal.needs_clarification.push('队伍数量无效，请输入正整数。');
    } else if (n > 2) {
      proposal.needs_clarification.push(`演示排程仅支持 1–2 支队伍；${n} 支需 B 的正式计算程序。`);
    } else {
      proposal.constraints.team_count = n;
      proposal.changes.push(`队伍上限 ${n} 支`);
    }
  }

  // 先消费完整数字，再校验整段时间。17:99 不能退化为 17:09。
  const depMatch =
    text.match(/(?:出发(?:时间)?(?:\s*(?:改为|调整为|设为|为))?|改为|调整为)\s*([+-]?\d+\s*(?:[:：点时]\s*[\d.:：+-]*(?:\s*分)?)?)/) ??
    text.match(/(?<![\d:：+-])([+-]?\d+\s*[:：点时]\s*[\d.:：+-]*(?:\s*分)?)\s*(?:出发|动身)/);
  if (depMatch) {
    const parts = depMatch[1].trim().match(/^(\d{1,2})\s*(?:[:：]\s*(\d{1,2})|[点时](?:\s*(\d{1,2})\s*分?)?)$/);
    const h = Number(parts?.[1]);
    const m = Number(parts?.[2] ?? parts?.[3] ?? 0);
    if (parts && h <= 23 && m <= 59) {
      const hh = String(h).padStart(2, '0');
      const mm = String(m).padStart(2, '0');
      proposal.constraints.departure_time = `${sceneDate}T${hh}:${mm}:00+08:00`;
      proposal.changes.push(`出发时间 ${hh}:${mm}（北京时间）`);
    } else {
      proposal.needs_clarification.push('出发时间无效，请输入有效时间，例如 17:10。');
    }
  }

  if (/优先/.test(text)) {
    if (selectedFieldIds.length > 0) {
      proposal.priority_field_ids = selectedFieldIds;
      proposal.changes.push(`优先处理所选 ${selectedFieldIds.length} 块田（仅同分排序）`);
    } else {
      proposal.needs_clarification.push('请先在地图或任务表选择优先田块，再提交“优先”目标。');
    }
  }

  if (proposal.changes.length === 0 && proposal.needs_clarification.length === 0 && text.trim() !== '') {
    proposal.needs_clarification.push('未识别可执行约束；可输入如“最多两支小队，17:10出发”。');
  }

  return proposal;
}
