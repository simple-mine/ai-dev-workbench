package common

import "strconv"

// ParsePaging 从 query 解析分页参数，缺省 page=1 size=20，size 上限 500
func ParsePaging(pageStr, sizeStr string) (page int, size int) {
	page, _ = strconv.Atoi(pageStr)
	if page < 1 {
		page = 1
	}
	size, _ = strconv.Atoi(sizeStr)
	if size < 1 {
		size = 20
	}
	if size > 500 {
		size = 500
	}
	return page, size
}

// Offset 分页 offset 计算
func Offset(page, size int) int {
	if page < 1 {
		page = 1
	}
	return (page - 1) * size
}
