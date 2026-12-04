package notice

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAdminAuthProtection(t *testing.T) {
	store, err := NewStore("")
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}

	weakHandler := NewAdminHandler(store, "short")
	req := httptest.NewRequest(http.MethodPost, "/api/admin/notices", bytes.NewBufferString(`{"message":"hi"}`))
	req.Header.Set("Authorization", "Bearer short")
	rec := httptest.NewRecorder()
	weakHandler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for weak token, got %d", rec.Code)
	}

	strongToken := "0123456789abcdef0123456789abcdef"
	admin := NewAdminHandler(store, strongToken)

	unauthReq := httptest.NewRequest(http.MethodPost, "/api/admin/notices", bytes.NewBufferString(`{"message":"hi"}`))
	unauthReq.Header.Set("Authorization", "Bearer wrong-token")
	unauthRec := httptest.NewRecorder()
	admin.ServeHTTP(unauthRec, unauthReq)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong token, got %d", unauthRec.Code)
	}

	okReq := httptest.NewRequest(http.MethodPost, "/api/admin/notices", bytes.NewBufferString(`{"title":"T","message":"M","level":"warning","ttlSeconds":300}`))
	okReq.Header.Set("Authorization", "Bearer "+strongToken)
	okRec := httptest.NewRecorder()
	admin.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for valid token, got %d", okRec.Code)
	}

	delReq := httptest.NewRequest(http.MethodDelete, "/api/admin/notices", nil)
	delReq.Header.Set("Authorization", "Bearer "+strongToken)
	delRec := httptest.NewRecorder()
	admin.ServeHTTP(delRec, delReq)
	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on delete, got %d", delRec.Code)
	}
	if len(store.ListSince(0)) != 0 {
		t.Fatalf("expected empty store after delete")
	}
}
