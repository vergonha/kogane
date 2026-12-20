package handlers

import (
	"errors"
	"log"
	"net/http"

	"kogane/internal/auth"
	"kogane/internal/database"
)

type loginData struct {
	IP, UserAgent, TurnstileSiteKey string
}

func (h *Handler) LoginPage(w http.ResponseWriter, r *http.Request) {
	// "GET /" is a catch-all pattern and logout/register redirect to /login: those two
	// serve the form, anything else is a real 404
	if r.URL.Path != "/" && r.URL.Path != "/login" {
		h.notFound(w)
		return
	}

	adminExists, err := h.Auth.AdminExists()
	if err != nil {
		log.Printf("check admin: %v", err)
		h.errorPage(w, http.StatusInternalServerError, "Internal error")
		return
	}

	if !adminExists {
		h.render(w, "register.html", loginData{IP: r.Header.Get("CF-Connecting-IP")})
		return
	}

	h.render(w, "login.html", loginData{
		IP:               r.Header.Get("CF-Connecting-IP"),
		UserAgent:        r.UserAgent(),
		TurnstileSiteKey: h.Config.TurnstileSiteKey,
	})
}

func (h *Handler) LoginSubmit(w http.ResponseWriter, r *http.Request) {
	ip := auth.ClientIP(r)
	if !h.Logins.Allow(ip) {
		log.Printf("login rate limit hit for %s", ip)
		h.errorPage(w, http.StatusTooManyRequests, "Too many login attempts")
		return
	}

	adminExists, err := h.Auth.AdminExists()
	if err != nil {
		log.Printf("check admin: %v", err)
		h.errorPage(w, http.StatusInternalServerError, "Internal error")
		return
	}

	if !adminExists {
		h.registerInitialAdmin(w, r)
		return
	}

	if !h.Turnstile.Verify(r) {
		h.errorPage(w, http.StatusUnauthorized, "Invalid CAPTCHA")
		return
	}

	userID, err := h.Auth.Authenticate(r.FormValue("username"), r.FormValue("password"))
	if err != nil {
		h.errorPage(w, http.StatusUnauthorized, "Invalid credentials")
		return
	}

	// Drop any older sessions so a login cannot leave a stale one usable.
	if err := h.Auth.DeleteByUserID(userID); err != nil {
		log.Printf("clear sessions for user %d: %v", userID, err)
		h.errorPage(w, http.StatusInternalServerError, "Internal error")
		return
	}

	if !h.startSession(w, userID) {
		return
	}

	h.Logins.Reset(ip)

	http.Redirect(w, r, "/dashboard", http.StatusSeeOther)
}

func (h *Handler) registerInitialAdmin(w http.ResponseWriter, r *http.Request) {
	username := r.FormValue("username")
	password := r.FormValue("password")

	created, err := h.Auth.CreateInitialAdmin(username, password, r.FormValue("password_confirm"))
	switch {
	case errors.Is(err, auth.ErrInvalidRegistration),
		errors.Is(err, auth.ErrPasswordsDoNotMatch):
		h.errorPage(w, http.StatusBadRequest, err.Error())
		return

	case err != nil:
		log.Printf("create initial admin: %v", err)
		h.errorPage(w, http.StatusConflict, "Could not create admin")
		return
	}

	if !created {
		http.Redirect(w, r, "/login", http.StatusSeeOther)
		return
	}

	userID, err := h.Auth.Authenticate(username, password)
	if err != nil {
		log.Printf("authenticate new admin: %v", err)
		h.errorPage(w, http.StatusInternalServerError, "Internal error")
		return
	}

	if !h.startSession(w, userID) {
		return
	}

	http.Redirect(w, r, "/", http.StatusSeeOther)
}

func (h *Handler) Logout(w http.ResponseWriter, r *http.Request, session database.Session) {
	if !auth.ValidCSRF(session, r.FormValue("csrf_token")) {
		h.errorPage(w, http.StatusForbidden, "Invalid CSRF")
		return
	}

	h.Auth.DeleteSession(r)
	h.Auth.ClearSessionCookie(w)

	http.Redirect(w, r, "/login", http.StatusSeeOther)
}

// startSession reports whether the session was created; it writes the error
// response itself when it was not.
func (h *Handler) startSession(w http.ResponseWriter, userID int64) bool {
	session, err := h.Auth.NewSession(userID)
	if err != nil {
		log.Printf("create session for user %d: %v", userID, err)
		h.errorPage(w, http.StatusInternalServerError, "Internal error")
		return false
	}

	h.Auth.SetSessionCookie(w, session.ID)
	return true
}
