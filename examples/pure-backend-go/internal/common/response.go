package common

import (
	"github.com/gin-gonic/gin"
)

// Resp 统一响应信封：所有 HTTP 接口必须用本结构返回，禁止裸返回业务对象
type Resp struct {
	Code    int         `json:"code"`
	Message string      `json:"message"`
	Data    interface{} `json:"data,omitempty"`
}

// OK 成功响应快捷构造
func OK(c *gin.Context, data interface{}) {
	c.JSON(200, Resp{Code: 0, Message: "ok", Data: data})
}

// Fail 失败响应快捷构造，code 必须取自错误码登记表
func Fail(c *gin.Context, code int, message string) {
	c.JSON(200, Resp{Code: code, Message: message})
}
