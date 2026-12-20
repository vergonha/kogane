package handlers

import (
	"database/sql"
	"errors"
	"log"
	"net/http"

	"kogane/internal/database"
	"kogane/internal/library"
)

type mangaPreviewData struct {
	Manga   library.Manga
	PageURL string
}

type mangaData struct {
	Manga       library.Manga
	CSRFToken   string
	Progress    database.ReadingProgress
	HasProgress bool
}

func (h *Handler) MangaPreview(w http.ResponseWriter, r *http.Request) {
	manga, ok := h.Library.ByTitle(r.URL.Query().Get("title"))
	if !ok {
		http.NotFound(w, r)
		return
	}

	h.render(w, "manga_preview.html", mangaPreviewData{
		Manga:   manga,
		PageURL: h.Config.PublicURL + r.URL.RequestURI(),
	})
}

func (h *Handler) MangaDetails(w http.ResponseWriter, r *http.Request, session database.Session) {
	manga, ok := h.Library.ByTitle(r.URL.Query().Get("title"))
	if !ok {
		h.notFound(w)
		return
	}

	progress, err := h.Repository.ReadingProgress.GetByUserAndManga(
		session.UserID,
		manga.Title,
	)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		log.Printf("read progress for %s: %v", manga.Title, err)
		h.errorPage(w, http.StatusInternalServerError, "Internal error")
		return
	}

	h.render(w, "manga.html", mangaData{
		Manga:       manga,
		CSRFToken:   session.CSRFToken,
		Progress:    progress,
		HasProgress: err == nil,
	})
}
