package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
)

type memoryAPI struct {
	plugin.API
	mu       sync.Mutex
	store    map[string][]byte
	denied   bool
	readOnly bool
	archived bool
	failCAS  bool
}

func (a *memoryAPI) GetChannelMember(channel, user string) (*model.ChannelMember, *model.AppError) {
	if a.denied || user == "outsider" {
		return nil, model.NewAppError("test", "denied", nil, "", 403)
	}
	return &model.ChannelMember{ChannelId: channel, UserId: user}, nil
}

func (a *memoryAPI) GetChannel(id string) (*model.Channel, *model.AppError) {
	c := &model.Channel{Id: id, DisplayName: "Project"}
	if a.archived {
		c.DeleteAt = 1
	}
	return c, nil
}

func (a *memoryAPI) HasPermissionToChannel(user, channel string, permission *model.Permission) bool {
	return !a.denied && !(a.readOnly && permission == model.PermissionCreatePost)
}

func (a *memoryAPI) KVGet(key string) ([]byte, *model.AppError) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return bytes.Clone(a.store[key]), nil
}

func (a *memoryAPI) KVCompareAndSet(key string, old, updated []byte) (bool, *model.AppError) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.failCAS || !bytes.Equal(a.store[key], old) {
		return false, nil
	}
	a.store[key] = bytes.Clone(updated)
	return true, nil
}

func setup() (*Plugin, *memoryAPI) {
	storage := &memoryAPI{store: make(map[string][]byte)}
	p := &Plugin{}
	p.API = storage
	return p, storage
}

func call(t *testing.T, p *Plugin, method, channel, user, body string, expected int) Board {
	t.Helper()
	r := httptest.NewRequest(method, "/api/boards/"+channel, strings.NewReader(body))
	r.Header.Set("Mattermost-User-ID", user)
	r.Header.Set("X-Requested-With", "XMLHttpRequest")
	w := httptest.NewRecorder()
	p.ServeHTTP(&plugin.Context{}, w, r)
	if w.Code != expected {
		t.Fatalf("%s: got %d, want %d: %s", body, w.Code, expected, w.Body.String())
	}
	var b Board
	if expected == 200 {
		if err := json.Unmarshal(w.Body.Bytes(), &b); err != nil {
			t.Fatal(err)
		}
	}
	return b
}

func TestBoardWorkflowAndPersistence(t *testing.T) {
	p, storage := setup()
	channel := model.NewId()
	b := call(t, p, "GET", channel, "alice", "", 200)
	if b.Version != 0 || len(b.Lists) != 3 || !b.CanEdit || len(storage.store) != 0 {
		t.Fatal("initial board should be available without persisting on GET")
	}
	b = call(t, p, "POST", channel, "alice", `{"kind":"add_card","version":0,"list_id":"todo","title":"Task","description":"Details"}`, 200)
	if b.Version != 1 || len(b.Cards) != 1 || b.Cards[0].CreatorID != "alice" {
		t.Fatal("card was not created")
	}
	cardID := b.Cards[0].ID
	b = call(t, p, "POST", channel, "bob", `{"kind":"move_card","version":1,"id":"`+cardID+`","list_id":"done"}`, 200)
	if b.Cards[0].ListID != "done" || b.Cards[0].UpdatedBy != "bob" {
		t.Fatal("shared card move failed")
	}
	// A fresh plugin instance sees the same persisted board.
	restarted := &Plugin{}
	restarted.API = storage
	b = call(t, restarted, "GET", channel, "bob", "", 200)
	if b.Version != 2 || b.Cards[0].ListID != "done" {
		t.Fatal("board did not survive plugin restart")
	}
	b = call(t, p, "POST", channel, "alice", `{"kind":"edit_card","version":2,"id":"`+cardID+`","list_id":"doing","title":"Renamed","description":"Updated"}`, 200)
	if b.Cards[0].Title != "Renamed" || b.Cards[0].Desc != "Updated" {
		t.Fatal("edit failed")
	}
	call(t, p, "POST", channel, "alice", `{"kind":"delete_list","version":3,"list_id":"doing"}`, 400)
	call(t, p, "POST", channel, "alice", `{"kind":"delete_card","version":3,"id":"`+cardID+`"}`, 200)
	b = call(t, p, "POST", channel, "alice", `{"kind":"delete_list","version":4,"list_id":"doing"}`, 200)
	if len(b.Cards) != 0 || len(b.Lists) != 2 {
		t.Fatal("deletion failed")
	}
	other := call(t, p, "GET", model.NewId(), "alice", "", 200)
	if other.Version != 0 || len(other.Cards) != 0 {
		t.Fatal("data leaked across channels")
	}
}

func TestPermissionsAndGuards(t *testing.T) {
	p, storage := setup()
	channel := model.NewId()
	body := `{"kind":"add_list","version":0,"title":"Backlog"}`
	call(t, p, "GET", channel, "", "", 401)
	call(t, p, "GET", channel, "outsider", "", 403)
	call(t, p, "POST", channel, "outsider", body, 403)
	call(t, p, "GET", "../invalid", "alice", "", 404)
	storage.readOnly = true
	b := call(t, p, "GET", channel, "alice", "", 200)
	if b.CanEdit {
		t.Fatal("read-only member given edit access")
	}
	call(t, p, "POST", channel, "alice", body, 403)
	storage.readOnly, storage.archived = false, true
	b = call(t, p, "GET", channel, "alice", "", 200)
	if b.CanEdit {
		t.Fatal("archived channel editable")
	}
	call(t, p, "POST", channel, "alice", body, 403)
	r := httptest.NewRequest("POST", "/api/boards/"+channel, strings.NewReader(body))
	r.Header.Set("Mattermost-User-ID", "alice")
	w := httptest.NewRecorder()
	p.ServeHTTP(&plugin.Context{}, w, r)
	if w.Code != 403 {
		t.Fatal("missing CSRF protection accepted")
	}
	if len(storage.store) != 0 {
		t.Fatal("denied requests modified storage")
	}
}

func TestConflictsAndInvalidInput(t *testing.T) {
	p, storage := setup()
	channel := model.NewId()
	body := `{"kind":"add_list","version":0,"title":"Backlog"}`
	call(t, p, "POST", channel, "alice", body, 200)
	call(t, p, "POST", channel, "bob", body, 409)
	for _, input := range []string{
		`{"kind":"add_card","version":1,"list_id":"missing","title":"Task"}`,
		`{"kind":"add_card","version":1,"list_id":"todo","title":" "}`,
		`{"kind":"unknown","version":1}`,
		`{"kind":"add_list","version":1,"extra":true}`,
		`{} {}`,
		strings.Repeat("x", 17000),
	} {
		call(t, p, "POST", channel, "alice", input, 400)
	}
	storage.failCAS = true
	call(t, p, "POST", channel, "alice", `{"kind":"add_list","version":1,"title":"Blocked"}`, 409)
	b := call(t, p, "GET", channel, "alice", "", 200)
	if b.Version != 1 || len(b.Lists) != 4 {
		t.Fatal("conflict or invalid request modified board")
	}
}

func TestApplyLimitsAndOrdering(t *testing.T) {
	b := Board{Lists: []List{{"todo", "To Do"}, {"done", "Done"}}, Cards: []Card{{ID: "a", ListID: "todo"}, {ID: "b", ListID: "done"}}}
	if err := apply(&b, Action{Kind: "move_card", ID: "a", ListID: "done"}, "alice"); err != nil || b.Cards[1].ID != "a" {
		t.Fatal("move did not append to destination")
	}
	if err := apply(&b, Action{Kind: "rename_list", ListID: "todo", Title: "Backlog"}, "alice"); err != nil || b.Lists[0].Name != "Backlog" {
		t.Fatal("rename failed")
	}
	if err := apply(&b, Action{Kind: "add_card", ListID: "todo", Title: strings.Repeat("x", 301)}, "alice"); err == nil {
		t.Fatal("oversized title accepted")
	}
	b.Cards = make([]Card, 500)
	if err := apply(&b, Action{Kind: "add_card", ListID: "todo", Title: "Overflow"}, "alice"); err == nil {
		t.Fatal("card limit not enforced")
	}
	b.Lists = []List{{"todo", "Only list"}}
	if err := apply(&b, Action{Kind: "delete_list", ListID: "todo"}, "alice"); err == nil {
		t.Fatal("deleted final list")
	}
}
