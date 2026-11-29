from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import quote

from .time_values import parse_timestamp


SOLVER_VERSION = "bounded-route-enumeration-1.0.0"
MAX_OPEN_TASKS = 8


@dataclass(frozen=True)
class Task:
    field_id: str
    node: str
    service_s: int
    deadline_s: int


@dataclass(frozen=True)
class Visit:
    field_id: str
    start_s: int
    end_s: int
    travel_s: int


Route = tuple[Visit, ...]
Plan = tuple[Route, ...]
TravelTable = dict[tuple[str, str], int | None]


@dataclass(frozen=True)
class Schedule:
    tasks: list[dict]
    on_time_count: int
    completed_count: int
    status: str


def _travel_times(constraints: dict, depot: str, nodes: set[str]) -> TravelTable:
    blocked = {frozenset((edge["from"], edge["to"])) for edge in constraints["blocked_edges"]}
    matrix = constraints["travel_time_matrix_s"]
    travel = {}
    for origin in sorted(nodes | {depot}):
        for destination in sorted(nodes):
            pair = (origin, destination)
            if origin == destination:
                travel[pair] = 0
            elif frozenset(pair) in blocked:
                travel[pair] = None
            else:
                seconds = matrix.get(origin, {}).get(destination)
                if type(seconds) is not int or seconds < 0:
                    raise ValueError(f"缺少有效的转场秒数 {origin} → {destination}。")
                travel[pair] = seconds
    return travel


def _route_key(route: Route) -> tuple:
    return (sum(visit.end_s for visit in route), tuple(visit.field_id for visit in route))


def _routes(
    tasks: tuple[Task, ...], depot: str, travel: TravelTable
) -> tuple[dict[frozenset[str], Route], dict[str, set[str]]]:
    """Keep the best route for each exact set of on-time fields."""
    routes: dict[frozenset[str], Route] = {}
    failures: dict[str, set[str]] = {task.field_id: set() for task in tasks}

    def extend(previous: str, elapsed_s: int, remaining: tuple[Task, ...], route: Route) -> None:
        if route:
            covered = frozenset(visit.field_id for visit in route)
            incumbent = routes.get(covered)
            if incumbent is None or _route_key(route) < _route_key(incumbent):
                routes[covered] = route
        for index, task in enumerate(remaining):
            travel_s = travel[previous, task.node]
            if travel_s is None:
                failures[task.field_id].add("转场受阻")
                continue
            start_s = elapsed_s + travel_s
            end_s = start_s + task.service_s
            if end_s > task.deadline_s:
                failures[task.field_id].add("预计完成时刻超过截止")
                continue
            stop = Visit(task.field_id, start_s, end_s, travel_s)
            extend(task.node, end_s, remaining[:index] + remaining[index + 1 :], (*route, stop))

    extend(depot, 0, tasks, ())
    return routes, failures


def _plan_key(plan: Plan) -> tuple:
    return (
        sum(visit.end_s for route in plan for visit in route),
        len(plan),
        tuple(tuple(visit.field_id for visit in route) for route in plan),
    )


def _plan(routes: dict[frozenset[str], Route], team_count: int) -> Plan:
    plans: dict[frozenset[str], Plan] = {frozenset(): ()}
    for _ in range(team_count):
        extended = plans.copy()
        for assigned, plan in plans.items():
            for fields, route in routes.items():
                if not assigned.isdisjoint(fields):
                    continue
                combined = assigned | fields
                candidate = (*plan, route)
                incumbent = extended.get(combined)
                if incumbent is None or _plan_key(candidate) < _plan_key(incumbent):
                    extended[combined] = candidate
        plans = extended
    _, best = min(plans.items(), key=lambda entry: (-len(entry[0]), _plan_key(entry[1])))
    return best


def schedule_preparation(scene: dict, field_nodes: dict[str, str]) -> Schedule:
    """Assign deadline-feasible, non-overlapping preparation tasks on a small matrix."""
    constraints = scene["constraints"]
    if constraints["priority_rule"] != "max_on_time_tasks":
        raise ValueError("当前排程目标须为 max_on_time_tasks。")
    if constraints["material_capacity"] is not None:
        raise ValueError("当前排程尚未支持物资容量约束。")
    team_count = constraints["team_count"]
    if type(team_count) is not int or team_count < 1:
        raise ValueError("team_count 须为至少 1 的整数。")
    field_ids = [ref["field_id"] for ref in scene["field_refs"]]
    fields = set(field_ids)
    if len(fields) != len(field_ids):
        raise ValueError("Scene.field_refs 存在重复田块。")
    locked = set(constraints["completed_tasks"])
    if not locked <= fields:
        raise ValueError("completed_tasks 须引用当前 Scene 的 field_id。")
    open_fields = fields - locked
    if len(open_fields) > MAX_OPEN_TASKS:
        raise ValueError(f"当前排程最多支持 {MAX_OPEN_TASKS} 项待编排任务。")
    if not isinstance(field_nodes, dict):
        raise ValueError("field_nodes 须为 field_id 到旅行节点的映射。")

    departure = parse_timestamp(constraints["departure_time"])
    deadlines = constraints["task_deadlines"]
    deadline_s = {}
    for field_id in field_ids:
        if field_id not in deadlines:
            raise ValueError(f"缺少田块 {field_id} 的任务截止时间。")
        deadline_s[field_id] = int((parse_timestamp(deadlines[field_id]) - departure).total_seconds())

    tasks = []
    for field_id in sorted(open_fields):
        node = field_nodes.get(field_id)
        if not isinstance(node, str) or not node.strip():
            raise ValueError(f"缺少田块 {field_id} 的旅行节点映射。")
        service_s = constraints["task_durations_s"].get(field_id)
        if type(service_s) is not int or service_s < 0:
            raise ValueError(f"缺少田块 {field_id} 的有效服务秒数。")
        tasks.append(Task(field_id, node, service_s, deadline_s[field_id]))

    depot = constraints["depot"]["depot_id"]
    travel = _travel_times(constraints, depot, {task.node for task in tasks})
    routes, failures = _routes(tuple(tasks), depot, travel)
    plan = _plan(routes, min(team_count, len(tasks)))
    scheduled = {
        visit.field_id: (f"team-{index}", visit)
        for index, route in enumerate(plan, start=1)
        for visit in route
    }
    reachable = set().union(*routes)

    rows = []
    for field_id in field_ids:
        task_id = "task-" + quote(field_id, safe="").replace(".", "%2E")
        row = {
            "task_id": task_id,
            "field_id": field_id,
            "team_id": None,
            "planned_start": None,
            "planned_end": None,
            "deadline": deadlines[field_id],
            "slack_s": None,
            "status": "unscheduled",
            "reason": "",
        }
        if field_id in locked:
            row["status"] = "completed_locked"
            row["reason"] = "场景已标记完成，班组与作业时间缺少独立记录。"
        elif field_id in scheduled:
            team_id, visit = scheduled[field_id]
            start = departure + timedelta(seconds=visit.start_s)
            end = departure + timedelta(seconds=visit.end_s)
            row.update(
                team_id=team_id,
                planned_start=start.isoformat(timespec="seconds"),
                planned_end=end.isoformat(timespec="seconds"),
                slack_s=deadline_s[field_id] - visit.end_s,
                status="scheduled",
                reason=f"转场 {visit.travel_s} 秒，服务 {visit.end_s - visit.start_s} 秒，按截止完成。",
            )
        elif field_id in reachable:
            row["reason"] = "该田块存在按时路线，当前队伍和截止条件下未选入本次安排。"
        else:
            details = "、".join(sorted(failures[field_id]))
            row["reason"] = f"无按时可行路线（{details}）。"
        rows.append(row)

    return Schedule(
        tasks=rows,
        on_time_count=len(scheduled),
        completed_count=len(scheduled) + len(locked),
        status="infeasible" if tasks and not scheduled else "feasible",
    )
