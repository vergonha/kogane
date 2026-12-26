package handlers

import (
	"log"
	"mime"
	"net/http"
	"path"
	"time"

	"kogane/internal/database"
	"kogane/internal/library"
)

func (h *Handler) PDF(w http.ResponseWriter, r *http.Request, _ database.Session) {
	title := r.URL.Query().Get("title")
	vol := r.URL.Query().Get("vol")

	if !library.ValidComponent(title) {
		http.Error(w, "Invalid parameters", http.StatusBadRequest)
		return
	}

	manga, ok := h.Library.ByTitle(title)
	if !ok || !manga.HasVolume(vol) {
		http.Error(w, "Invalid parameters", http.StatusBadRequest)
		return
	}

	// download=1 makes the browser save the file instead of opening it inline,
	// which is the only way to get a volume onto a phone. mime.FormatMediaType
	// takes care of quoting and of non-ascii names (rfc 2231).
	var disposition string
	if r.URL.Query().Get("download") == "1" {
		disposition = mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(vol)})
	}

	url, err := h.Storage.PresignGetObject(r.Context(), title+"/"+vol, disposition, 15*time.Minute)
	if err != nil {
		log.Printf("presign %s/%s: %v", title, vol, err)
		http.Error(w, "Error generating download link", http.StatusInternalServerError)
		return
	}

	http.Redirect(w, r, url, http.StatusTemporaryRedirect)
}
