package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestVerifiedContentHint(t *testing.T) {
	dir := t.TempDir()
	app := approvedApplication{Repo: "test/site", Source: strings.Repeat("a", 40), Digest: strings.Repeat("b", 64), WorkflowRunID: 9, Directory: dir}
	pointer, receipt := filepath.Join(dir, "approval"), filepath.Join(dir, "proof")
	if err := writeJSONAtomic(pointer, app); err != nil {
		t.Fatal(err)
	}
	head := strings.Repeat("c", 40)
	proof := map[string]any{"commit": head, "applicationCommit": app.Source, "applicationPackage": app.Digest,
		"publicationToken": "epoch", "versionId": "v1", "releaseId": "r1", "verification": "release-identity-and-snapshot", "outcome": "already_current"}
	if err := writeJSONAtomic(receipt, proof); err != nil {
		t.Fatal(err)
	}
	p := readVerifiedProof(receipt, head, app)
	if !p.fresh(head, time.Now()) || p.fresh("new", time.Now()) || p.fresh(head, p.verifiedAt.Add(30*time.Minute)) || p.fresh(head, p.verifiedAt.Add(-time.Second)) {
		t.Fatal("invalid freshness window")
	}
	if readVerifiedProof(receipt, "new", app).fresh("new", time.Now()) {
		t.Fatal("wrong head")
	}
	for _, scenario := range []string{"same", "rotated", "release", "version", "unpublished", "redirect", "bad", "pointer"} {
		t.Run(scenario, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer fixture" || r.URL.Path != "/v1/canvases/test" || r.Method != "GET" {
					t.Error("unexpected request")
				}
				v := map[string]string{"id": "v1", "releaseId": "r1"}
				c := map[string]any{"publicationState": "published", "publicationToken": "epoch", "currentVersionId": "v1", "currentVersion": v}
				switch scenario {
				case "rotated":
					c["publicationToken"] = "rollback"
				case "release":
					v["releaseId"] = "other"
				case "version":
					c["currentVersionId"] = "other"
				case "unpublished":
					c["publicationState"] = "unpublished"
				case "redirect":
					http.Redirect(w, r, "/other", http.StatusFound)
					return
				case "bad":
					w.Write([]byte("{"))
					return
				case "pointer":
					t.Error("read after pointer change")
				}
				json.NewEncoder(w).Encode(c)
			}))
			defer server.Close()
			if scenario == "pointer" {
				if err := os.Remove(pointer); err != nil {
					t.Fatal(err)
				}
			}
			same, err := p.unchanged(context.Background(), localBuildConfig{ApplicationPointer: pointer, CanvasAPIURL: server.URL + "/v1/canvases/test"}, "fixture")
			if (err != nil) != (scenario == "bad" || scenario == "redirect") || same != (scenario == "same") {
				t.Fatalf("same %v, error %v", same, err)
			}
		})
	}
}

func TestIdleRecoveryAndActivity(t *testing.T) {
	path := filepath.Join(t.TempDir(), "signal")
	synctest.Test(t, func(t *testing.T) {
		var runs atomic.Int32
		w := newActivityWorker(func(ctx context.Context) error { runs.Add(1); return nil }, time.Minute, time.Minute, path)
		defer w.close()
		synctest.Wait()
		time.Sleep(4 * time.Minute)
		synctest.Wait()
		if runs.Load() != 1 {
			t.Fatalf("idle runs %d", runs.Load())
		}
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatal("startup generated activity")
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		if runs.Load() != 2 {
			t.Fatal("missing recovery")
		}
		time.Sleep(90 * time.Second)
		w.noteActivity()
		synctest.Wait()
		for i := 0; i < 20; i++ {
			w.noteActivity()
		}
		synctest.Wait()
		if runs.Load() != 3 {
			t.Fatalf("return runs %d", runs.Load())
		}
		if b, err := os.ReadFile(path); err != nil || len(b) != 0 {
			t.Fatal("expected empty hint")
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		if runs.Load() != 4 {
			t.Fatal("missing active check")
		}
		w.enqueue()
		synctest.Wait()
		if runs.Load() != 5 {
			t.Fatal("push did not wake worker")
		}
	})
}

func TestUnchangedWorkerUsesOnlyRefAndStatus(t *testing.T) {
	dir := t.TempDir()
	app := approvedApplication{Repo: "test/site", Source: strings.Repeat("a", 40), Digest: strings.Repeat("b", 64), WorkflowRunID: 9, Directory: dir}
	pointer := filepath.Join(dir, "approval")
	if err := writeJSONAtomic(pointer, app); err != nil {
		t.Fatal(err)
	}
	head := strings.Repeat("c", 40)
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		switch r.URL.Path {
		case "/repos/test/site/git/ref/heads/main":
			json.NewEncoder(w).Encode(map[string]any{"object": map[string]string{"sha": head}})
		case "/v1/canvases/test":
			w.Write([]byte(`{"publicationState":"published","publicationToken":"epoch","currentVersionId":"v1","currentVersion":{"id":"v1","releaseId":"r1"}}`))
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
		}
	}))
	defer server.Close()
	g := &GitHub{cfg: Config{Repo: app.Repo, CanvasDropToken: "fixture", LocalBuild: localBuildConfig{Mode: "content", ApplicationPointer: pointer, CanvasAPIURL: server.URL + "/v1/canvases/test"}},
		httpc:   &http.Client{Transport: &rewriteTransport{addr: strings.TrimPrefix(server.URL, "http://")}},
		instTok: "fixture", instExp: time.Now().Add(time.Hour),
		verifiedContent: contentProof{Commit: head, PublicationToken: "epoch", ReleaseID: "r1", VersionID: "v1", approval: app, verifiedAt: time.Now()}}
	before := g.verifiedContent
	if err := g.prepareContent(context.Background(), g.contentHead, nil); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 2 || g.verifiedContent != before {
		t.Fatal("unexpected work or extended checkpoint")
	}
}
