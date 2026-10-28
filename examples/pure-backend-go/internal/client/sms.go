package client

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// SendSms 调用短信中台发送短信。
// 接线约定：POST {SMS_BASE_URL}/api/v2/sms/send
// 鉴权：x-app-key + x-signature（HMAC-SHA256(appSecret, appKey+timestamp)），x-timestamp 为秒级时间戳
func SendSms(phones []string, content string) (string, error) {
	baseUrl := os.Getenv("SMS_BASE_URL")
	appKey := os.Getenv("SMS_APP_KEY")
	appSecret := os.Getenv("SMS_APP_SECRET")

	ts := fmt.Sprintf("%d", time.Now().Unix())
	sign := hmacSha256(appSecret, appKey+ts)

	body := map[string]interface{}{
		"phones":  strings.Join(phones, ","),
		"content": content,
	}
	payload, _ := json.Marshal(body)

	req, err := http.NewRequest("POST", baseUrl+"/api/v2/sms/send", strings.NewReader(string(payload)))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-app-key", appKey)
	req.Header.Set("x-timestamp", ts)
	req.Header.Set("x-signature", sign)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return string(raw), nil
}

// QuerySmsStatus 查询短信发送状态：GET {SMS_BASE_URL}/api/v2/sms/status/{msgId}
func QuerySmsStatus(msgId string) (string, error) {
	baseUrl := os.Getenv("SMS_BASE_URL")
	appKey := os.Getenv("SMS_APP_KEY")
	appSecret := os.Getenv("SMS_APP_SECRET")
	ts := fmt.Sprintf("%d", time.Now().Unix())

	req, err := http.NewRequest("GET", baseUrl+"/api/v2/sms/status/"+msgId, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("x-app-key", appKey)
	req.Header.Set("x-timestamp", ts)
	req.Header.Set("x-signature", hmacSha256(appSecret, appKey+ts))

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return string(raw), nil
}

func hmacSha256(secret, s string) string {
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(s))
	return hex.EncodeToString(h.Sum(nil))
}
