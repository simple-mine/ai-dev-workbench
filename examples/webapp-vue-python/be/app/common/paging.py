"""分页工具：query 参数解析与页码换算。"""


def parse_paging(page: str | None, size: str | None) -> tuple[int, int]:
    """缺省 page=1 size=20，size 上限 500。"""
    p = max(int(page or 1), 1)
    s = int(size or 20)
    s = min(max(s, 1), 500)
    return p, s


def offset(page: int, size: int) -> int:
    return (max(page, 1) - 1) * size
