package main

import (
	"log"
	"os"

	"github.com/example/budget-notify/internal/client"
	"github.com/gin-gonic/gin"
)

func main() {
	r := gin.Default()

	r.POST("/api/v1/notify/send", func(c *gin.Context) {
		var req struct {
			Phones  []string `json:"phones"`
			Content string   `json:"content"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			c.JSON(400, gin.H{"code": 400, "message": err.Error()})
			return
		}
		result, err := client.SendSms(req.Phones, req.Content)
		if err != nil {
			c.JSON(500, gin.H{"code": 500, "message": err.Error()})
			return
		}
		c.JSON(200, gin.H{"code": 0, "message": "ok", "data": result})
	})

	port := os.Getenv("APP_PORT")
	if port == "" {
		port = "8080"
	}
	log.Fatal(r.Run(":" + port))
}
