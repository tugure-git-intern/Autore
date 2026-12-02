package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Tes contoh: menguji perilaku HTTP, bukan teks sapaan.
// Ganti sapaan di main.go sesukamu — tes ini tetap hijau.
func TestHandlerMenjawabTitikDanHealth(t *testing.T) {
	for _, tc := range []struct {
		path   string
		status int
		isi    string // kosong = isi tidak diperiksa, hanya tidak boleh kosong
	}{
		{"/", http.StatusOK, ""},
		{"/health", http.StatusOK, `{"status":"ok"}`},
		{"/tidak-ada", http.StatusNotFound, "404 page not found"},
	} {
		rec := httptest.NewRecorder()
		handler(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if rec.Code != tc.status {
			t.Errorf("%s: status %d, mau %d", tc.path, rec.Code, tc.status)
		}
		badan := rec.Body.String()
		if tc.isi != "" && !strings.Contains(badan, tc.isi) {
			t.Errorf("%s: body %q tidak memuat %q", tc.path, badan, tc.isi)
		}
		if tc.path == "/" && strings.TrimSpace(badan) == "" {
			t.Errorf("%s: body kosong", tc.path)
		}
	}
}
