import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const authState = vi.hoisted(() => ({
  userId: "user-1",
  authListener: null,
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
}));

vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      getSession: (...args) => authState.getSession(...args),
      onAuthStateChange: (...args) => authState.onAuthStateChange(...args),
    },
  },
}));

const cacheCases = [
  {
    name: "complaint history",
    ttl: 10_000,
    read: (api) => api.getStaffComplaintHistory(1),
    path: "/staff/complaints/history",
  },
  {
    name: "staff reports summary",
    ttl: 30_000,
    read: (api) => api.getStaffReports(),
    path: "/staff/reports/summary",
  },
  {
    name: "feedback monitoring",
    ttl: 5_000,
    read: (api) => api.getFeedbackMonitoring({ page: 1, rating: 5 }),
    path: "/feedback",
  },
];

const historyPath = "/staff/complaints/history";
const reportsPath = "/staff/reports/summary";
const feedbackPath = "/feedback";

const mutationCases = [
  {
    name: "createComplaint",
    invalidates: [historyPath, reportsPath],
    run: (api) => api.createComplaint({
      barangay_id: "barangay-1",
      category_id: "category-1",
      title: "Road damage",
      description: "A damaged road needs attention.",
    }),
  },
  {
    name: "reviewComplaint",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.reviewComplaint("complaint-1", "accepted"),
  },
  {
    name: "routeComplaint",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.routeComplaint("complaint-1", "assignee-1", "Routing reason."),
  },
  {
    name: "assignComplaintToPersonnel",
    invalidates: [historyPath, feedbackPath],
    run: (api) => api.assignComplaintToPersonnel(
      "complaint-1",
      "personnel-1",
      "Assignment reason."
    ),
  },
  {
    name: "requestComplaintEscalation",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.requestComplaintEscalation(
      "complaint-1",
      "department-1",
      "Escalation reason."
    ),
  },
  {
    name: "reviewStaffEscalation",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.reviewStaffEscalation("escalation-1", {
      decision: "accepted",
      review_comment: "Reviewed and accepted.",
    }),
  },
  {
    name: "recordDepartmentEscalationOutcome",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.recordDepartmentEscalationOutcome(
      "escalation-1",
      "Outcome recorded."
    ),
  },
  {
    name: "submitComplaintResolution",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.submitComplaintResolution(
      "complaint-1",
      "Completed the required repair.",
      "before.jpg",
      "2025-01-01",
      []
    ),
  },
  {
    name: "reviewResolution",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.reviewResolution("resolution-1", "approved"),
  },
  {
    name: "startDepartmentPersonnelWork",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.startDepartmentPersonnelWork("complaint-1"),
  },
  {
    name: "startBarangayHeadWork",
    invalidates: [historyPath, reportsPath, feedbackPath],
    run: (api) => api.startBarangayHeadWork("complaint-1"),
  },
  {
    name: "submitCitizenFeedback",
    invalidates: [feedbackPath],
    run: (api) => api.submitCitizenFeedback("complaint-1", 5, "Good service."),
  },
];

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function endpointRequestCount(fetchMock, path, method = "GET") {
  return fetchMock.mock.calls.filter(([url, options]) => {
    const requestUrl = new URL(url, "http://localhost");
    return requestUrl.pathname.endsWith(path)
      && (options.method || "GET") === method;
  }).length;
}

async function flushPromises() {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

let api;
let fetchMock;
let fetchResponder;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));

  authState.userId = "user-1";
  authState.authListener = null;
  authState.getSession.mockReset();
  authState.getSession.mockImplementation(async () => ({
    data: {
      session: {
        access_token: "test-access-token",
        user: authState.userId ? { id: authState.userId } : null,
      },
    },
    error: null,
  }));
  authState.onAuthStateChange.mockReset();
  authState.onAuthStateChange.mockImplementation((callback) => {
    authState.authListener = callback;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });

  let responseNumber = 0;
  fetchResponder = async (url) => ({ request: ++responseNumber, url });
  fetchMock = vi.fn(async (url, options) => {
    const response = await fetchResponder(url, options);
    return response instanceof Response
      ? response
      : jsonResponse(response.body ?? response);
  });
  vi.stubGlobal("fetch", fetchMock);

  api = await import("./api.js");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("System Administrator complaint list cache", () => {
  const path = "/admin/complaints";

  it("fetches the administrator complaint list on the first request", async () => {
    const response = { data: [{ id: "complaint-1" }], pagination: { current_page: 1 } };
    fetchResponder = async () => response;

    await expect(api.getAdminComplaints()).resolves.toEqual(response);
    expect(endpointRequestCount(fetchMock, path)).toBe(1);
    expect(new URL(fetchMock.mock.calls[0][0], "http://localhost").searchParams.get("page")).toBe("1");
  });

  it("uses the same user's cached response for a page within 10 seconds", async () => {
    const first = await api.getAdminComplaints(2);

    expect(await api.getAdminComplaints(2)).toEqual(first);
    expect(endpointRequestCount(fetchMock, path)).toBe(1);
  });

  it("keeps different pages in separate cache entries", async () => {
    await api.getAdminComplaints(1);
    await api.getAdminComplaints(2);
    await api.getAdminComplaints(1);

    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it("does not share cached responses between authenticated users", async () => {
    await api.getAdminComplaints(1);
    authState.userId = "user-2";

    await api.getAdminComplaints(1);
    await api.getAdminComplaints(1);

    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it("deduplicates concurrent requests for the same user and page", async () => {
    const response = deferred();
    fetchResponder = () => response.promise;

    const first = api.getAdminComplaints(3);
    const second = api.getAdminComplaints(3);
    await flushPromises();

    expect(endpointRequestCount(fetchMock, path)).toBe(1);
    response.resolve({ data: [{ id: "shared" }] });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { data: [{ id: "shared" }] },
      { data: [{ id: "shared" }] },
    ]);
  });

  it("fetches again when the 10-second cache entry expires", async () => {
    const first = await api.getAdminComplaints(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(await api.getAdminComplaints(1)).toEqual(first);
    await vi.advanceTimersByTimeAsync(1);

    expect(await api.getAdminComplaints(1)).not.toEqual(first);
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it("force refresh bypasses a valid cached response", async () => {
    const first = await api.getAdminComplaints(1);
    const refreshed = await api.getAdminComplaints(1, { forceRefresh: true });

    expect(refreshed).not.toEqual(first);
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
    expect(await api.getAdminComplaints(1)).toEqual(refreshed);
  });

  it("does not cache failed requests", async () => {
    fetchResponder = async () => jsonResponse({ message: "Unavailable" }, 503);
    await expect(api.getAdminComplaints(1)).rejects.toThrow("Unavailable");

    fetchResponder = async () => ({ data: [{ id: "recovered" }] });
    await expect(api.getAdminComplaints(1)).resolves.toEqual({
      data: [{ id: "recovered" }],
    });
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])(
    "%s clears cached and pending administrator complaint responses",
    async (event) => {
      await api.getAdminComplaints(1);
      authState.authListener(event, null);
      await api.getAdminComplaints(1);
      expect(endpointRequestCount(fetchMock, path)).toBe(2);

      const stale = deferred();
      fetchResponder = () => stale.promise;
      const oldRequest = api.getAdminComplaints(2);
      await flushPromises();
      authState.authListener(event, null);
      fetchResponder = async () => ({ data: [{ id: "fresh" }] });
      await expect(api.getAdminComplaints(2)).resolves.toEqual({
        data: [{ id: "fresh" }],
      });
      stale.resolve({ data: [{ id: "stale" }] });
      await oldRequest;
      await expect(api.getAdminComplaints(2)).resolves.toEqual({
        data: [{ id: "fresh" }],
      });
      expect(endpointRequestCount(fetchMock, path)).toBe(4);
    }
  );

  it("does not let a superseded request overwrite the newer response or pending entry", async () => {
    const oldResponse = deferred();
    const newResponse = deferred();
    fetchResponder = vi.fn()
      .mockImplementationOnce(() => oldResponse.promise)
      .mockImplementationOnce(() => newResponse.promise);

    const oldRequest = api.getAdminComplaints(1);
    await flushPromises();
    const refreshedRequest = api.getAdminComplaints(1, { forceRefresh: true });
    await flushPromises();
    expect(endpointRequestCount(fetchMock, path)).toBe(2);

    oldResponse.resolve({ data: [{ id: "old" }] });
    await expect(oldRequest).resolves.toEqual({ data: [{ id: "old" }] });
    const concurrentWithRefresh = api.getAdminComplaints(1);
    await flushPromises();
    expect(endpointRequestCount(fetchMock, path)).toBe(2);

    newResponse.resolve({ data: [{ id: "new" }] });
    await expect(refreshedRequest).resolves.toEqual({ data: [{ id: "new" }] });
    await expect(concurrentWithRefresh).resolves.toEqual({ data: [{ id: "new" }] });

    await expect(api.getAdminComplaints(1)).resolves.toEqual({
      data: [{ id: "new" }],
    });
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });
});

describe("Notification list cache", () => {
  const path = "/notifications";
  const rawNotificationPage = (page = 1, id = `notification-${page}`) => ({
    message: "Notifications retrieved Successfully",
    data: {
      current_page: page,
      last_page: 3,
      per_page: 10,
      total: 21,
      next_page_url: page < 3 ? `http://localhost/api/notifications?page=${page + 1}` : null,
      prev_page_url: page > 1 ? `http://localhost/api/notifications?page=${page - 1}` : null,
      data: [{ id, is_read: false }],
    },
  });

  it("fetches the first list response and returns its normalized shape", async () => {
    fetchResponder = async () => rawNotificationPage();

    await expect(api.getCitizenNotificationsPage()).resolves.toEqual({
      notifications: [{ id: "notification-1", is_read: false }],
      currentPage: 1,
      lastPage: 3,
      perPage: 10,
      total: 21,
      nextPageUrl: "http://localhost/api/notifications?page=2",
      previousPageUrl: null,
      hasMore: true,
    });
    expect(endpointRequestCount(fetchMock, path)).toBe(1);
  });

  it("reuses the same user's normalized page response within its 10-second TTL", async () => {
    fetchResponder = async () => rawNotificationPage();
    const first = await api.getCitizenNotificationsPage(1);

    expect(await api.getCitizenNotificationsPage(1)).toEqual(first);
    expect(endpointRequestCount(fetchMock, path)).toBe(1);
  });

  it("keeps pages and authenticated users in separate entries", async () => {
    await api.getCitizenNotificationsPage(1);
    await api.getCitizenNotificationsPage(2);
    authState.userId = "user-2";
    await api.getCitizenNotificationsPage(1);
    authState.userId = "user-1";
    await api.getCitizenNotificationsPage(1);

    expect(endpointRequestCount(fetchMock, path)).toBe(3);
  });

  it("keeps getCitizenNotifications returning only the notification array", async () => {
    fetchResponder = async () => rawNotificationPage();

    await expect(api.getCitizenNotifications()).resolves.toEqual([
      { id: "notification-1", is_read: false },
    ]);
  });

  it("deduplicates concurrent non-signal requests for the same user and page", async () => {
    const response = deferred();
    fetchResponder = () => response.promise;
    const first = api.getCitizenNotificationsPage(2);
    const second = api.getCitizenNotificationsPage(2);
    await flushPromises();

    expect(endpointRequestCount(fetchMock, path)).toBe(1);
    response.resolve(rawNotificationPage(2));
    await expect(Promise.all([first, second])).resolves.toMatchObject([
      { currentPage: 2 },
      { currentPage: 2 },
    ]);
  });

  it("fetches a new response after the 10-second TTL expires", async () => {
    fetchResponder = async () => rawNotificationPage();
    const first = await api.getCitizenNotificationsPage(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(await api.getCitizenNotificationsPage(1)).toEqual(first);
    await vi.advanceTimersByTimeAsync(1);

    expect(await api.getCitizenNotificationsPage(1)).toEqual(first);
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it("force refresh bypasses a valid entry and replaces it after success", async () => {
    let responseNumber = 0;
    fetchResponder = async () => rawNotificationPage(1, `notification-${++responseNumber}`);
    await api.getCitizenNotificationsPage(1);
    const refreshed = await api.getCitizenNotificationsPage(1, { forceRefresh: true });

    expect(refreshed.notifications[0].id).toBe("notification-2");
    expect(await api.getCitizenNotificationsPage(1)).toEqual(refreshed);
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it("does not cache failed responses", async () => {
    fetchResponder = async () => jsonResponse({ message: "Unavailable" }, 503);
    await expect(api.getCitizenNotificationsPage(1)).rejects.toThrow("Unavailable");
    fetchResponder = async () => rawNotificationPage();

    await api.getCitizenNotificationsPage(1);
    await api.getCitizenNotificationsPage(1);
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it("keeps a valid entry when a forced refresh fails", async () => {
    fetchResponder = async () => rawNotificationPage(1, "cached");
    const cached = await api.getCitizenNotificationsPage(1);
    fetchResponder = async () => jsonResponse({ message: "Refresh failed" }, 503);

    await expect(api.getCitizenNotificationsPage(1, { forceRefresh: true }))
      .rejects.toThrow("Refresh failed");
    await expect(api.getCitizenNotificationsPage(1)).resolves.toEqual(cached);
    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])(
    "%s clears the list cache and prevents pending responses from repopulating it",
    async (event) => {
      fetchResponder = async () => rawNotificationPage();
      await api.getCitizenNotificationsPage(1);
      authState.authListener(event, null);
      await api.getCitizenNotificationsPage(1);
      expect(endpointRequestCount(fetchMock, path)).toBe(2);

      const stale = deferred();
      fetchResponder = () => stale.promise;
      const oldRequest = api.getCitizenNotificationsPage(2);
      await flushPromises();
      authState.authListener(event, null);
      fetchResponder = async () => rawNotificationPage(2, "fresh");
      const fresh = await api.getCitizenNotificationsPage(2);
      stale.resolve(rawNotificationPage(2, "stale"));
      await oldRequest;
      expect(await api.getCitizenNotificationsPage(2)).toEqual(fresh);
      expect(endpointRequestCount(fetchMock, path)).toBe(4);
    }
  );

  const successfulInvalidatingMutations = [
    { name: "mark one read", run: () => api.markNotificationAsRead("notification-1") },
    { name: "mark all read", run: () => api.markAllNotificationsAsRead() },
    {
      name: "citizen complaint creation",
      run: () => api.createComplaint({
        barangay_id: "barangay-1",
        category_id: "category-1",
        title: "Road damage",
        description: "A damaged road needs attention.",
      }),
    },
    { name: "complaint review", run: () => api.reviewComplaint("complaint-1", "accepted") },
    { name: "complaint routing", run: () => api.routeComplaint("complaint-1", "assignee-1", "Routing reason.") },
    { name: "personnel assignment", run: () => api.assignComplaintToPersonnel("complaint-1", "personnel-1", "Assignment reason.") },
    { name: "Department Personnel work start", run: () => api.startDepartmentPersonnelWork("complaint-1") },
    { name: "Barangay Head work start", run: () => api.startBarangayHeadWork("complaint-1") },
    { name: "staff escalation review", run: () => api.reviewStaffEscalation("escalation-1", { decision: "accepted", review_comment: "Reviewed." }) },
    {
      name: "approved resolution",
      run: () => api.reviewResolution("resolution-1", "approved"),
      response: { data: { complaint: { status: "resolved" } } },
    },
  ];

  it.each(successfulInvalidatingMutations)("successful $name invalidates the current user's list", async (mutation) => {
    fetchResponder = async (_url, options) => options.method
      ? (mutation.response || { success: true })
      : rawNotificationPage();
    await api.getCitizenNotificationsPage(1);
    await mutation.run();
    await api.getCitizenNotificationsPage(1);

    expect(endpointRequestCount(fetchMock, path)).toBe(2);
  });

  it("does not invalidate the list for a returned resolution with unchanged complaint status", async () => {
    fetchResponder = async (_url, options) => options.method
      ? { data: { complaint: { status: "in_progress" } } }
      : rawNotificationPage();
    await api.getCitizenNotificationsPage(1);
    await api.reviewResolution("resolution-1", "returned", "Please revise.");
    await api.getCitizenNotificationsPage(1);

    expect(endpointRequestCount(fetchMock, path)).toBe(1);
  });

  it.each([
    { name: "mark one read", run: () => api.markNotificationAsRead("notification-1") },
    { name: "complaint review", run: () => api.reviewComplaint("complaint-1", "accepted") },
    {
      name: "citizen complaint creation",
      run: () => api.createComplaint({
        barangay_id: "barangay-1",
        category_id: "category-1",
        title: "Road damage",
        description: "A damaged road needs attention.",
      }),
    },
  ])("failed $name preserves the cached list", async (mutation) => {
    fetchResponder = async (_url, options) => options.method
      ? jsonResponse({ message: "Mutation failed" }, 500)
      : rawNotificationPage();
    await api.getCitizenNotificationsPage(1);
    await expect(mutation.run()).rejects.toThrow("Mutation failed");
    await api.getCitizenNotificationsPage(1);

    expect(endpointRequestCount(fetchMock, path)).toBe(1);
  });

  it("does not share signal-bound pending work and keeps cancellation local", async () => {
    const controller = new AbortController();
    const fetchRequests = [];
    fetchResponder = (_url, options) => new Promise((resolve, reject) => {
      fetchRequests.push({ resolve, reject });
      options.signal.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "AbortError"));
      }, { once: true });
    });

    const signalRequest = api.getCitizenNotificationsPage(1, { signal: controller.signal });
    await flushPromises();
    const ordinaryRequest = api.getCitizenNotificationsPage(1);
    await flushPromises();
    expect(endpointRequestCount(fetchMock, path)).toBe(2);

    controller.abort();
    await expect(signalRequest).rejects.toMatchObject({ name: "AbortError" });
    fetchRequests[1].resolve(jsonResponse(rawNotificationPage()));
    await expect(ordinaryRequest).resolves.toMatchObject({ currentPage: 1 });
    expect(await api.getCitizenNotificationsPage(1)).toMatchObject({ currentPage: 1 });
  });

  it("does not return a cached response when the caller signal is already aborted", async () => {
    fetchResponder = async () => rawNotificationPage();
    await api.getCitizenNotificationsPage(1);
    const controller = new AbortController();
    controller.abort();

    await expect(api.getCitizenNotificationsPage(1, { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(endpointRequestCount(fetchMock, path)).toBe(1);
  });

  it("allows a non-aborted signal-bearing call to reuse a valid entry", async () => {
    fetchResponder = async () => rawNotificationPage();
    const cached = await api.getCitizenNotificationsPage(1);
    const controller = new AbortController();

    await expect(api.getCitizenNotificationsPage(1, { signal: controller.signal }))
      .resolves.toEqual(cached);
    expect(endpointRequestCount(fetchMock, path)).toBe(1);
  });

  it("does not let an older forced request replace or remove a newer pending request", async () => {
    const older = deferred();
    const newer = deferred();
    fetchResponder = vi.fn()
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => newer.promise);
    const oldRequest = api.getCitizenNotificationsPage(1);
    await flushPromises();
    const refreshed = api.getCitizenNotificationsPage(1, { forceRefresh: true });
    await flushPromises();

    older.resolve(rawNotificationPage(1, "older"));
    await oldRequest;
    const concurrentWithRefresh = api.getCitizenNotificationsPage(1);
    await flushPromises();
    expect(endpointRequestCount(fetchMock, path)).toBe(2);

    newer.resolve(rawNotificationPage(1, "newer"));
    await expect(refreshed).resolves.toMatchObject({ notifications: [{ id: "newer" }] });
    await expect(concurrentWithRefresh).resolves.toMatchObject({ notifications: [{ id: "newer" }] });
    await expect(api.getCitizenNotificationsPage(1)).resolves.toMatchObject({
      notifications: [{ id: "newer" }],
    });
  });
});

describe("LGU Staff API response caches", () => {
  it.each(cacheCases)("$name returns a cached response within its TTL", async (cache) => {
    const first = await cache.read(api);
    const second = await cache.read(api);

    expect(second).toEqual(first);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);
  });

  it.each(cacheCases)("$name expires at its configured TTL", async (cache) => {
    const first = await cache.read(api);
    await vi.advanceTimersByTimeAsync(cache.ttl - 1);
    expect(await cache.read(api)).toEqual(first);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    const refreshed = await cache.read(api);
    expect(refreshed).not.toEqual(first);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(cacheCases)("$name deduplicates concurrent identical requests", async (cache) => {
    const response = deferred();
    fetchResponder = () => response.promise;

    const firstRequest = cache.read(api);
    const secondRequest = cache.read(api);
    await flushPromises();

    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);
    response.resolve({ shared: true });
    await expect(Promise.all([firstRequest, secondRequest])).resolves.toEqual([
      { shared: true },
      { shared: true },
    ]);
  });

  it("uses separate complaint history entries for different pages", async () => {
    await api.getStaffComplaintHistory(1);
    const pageTwo = await api.getStaffComplaintHistory(2);
    await api.getStaffComplaintHistory(1);

    expect(endpointRequestCount(fetchMock, historyPath)).toBe(2);
    expect(fetchMock.mock.calls.map(([url]) => new URL(url, "http://localhost").searchParams.get("page")))
      .toEqual(["1", "2"]);
    expect(pageTwo.url).toContain("page=2");
  });

  it("caches only the staff report summary endpoint", async () => {
    await api.getStaffReports();
    await api.getStaffReports();
    await api.createStaffReport("2025-01-01", "2025-01-31");
    await api.uploadStaffReportPdf("report-1", new Blob(["pdf"]), "report.pdf");
    await api.getStaffReportPdfSignedUrl("report-1");
    await api.getStaffReportPdfSignedUrl("report-1");
    await api.getStaffReports();

    expect(endpointRequestCount(fetchMock, reportsPath)).toBe(1);
    expect(endpointRequestCount(fetchMock, "/staff/reports", "POST")).toBe(1);
    expect(endpointRequestCount(fetchMock, "/staff/reports/report-1/pdf", "POST")).toBe(1);
    expect(endpointRequestCount(fetchMock, "/staff/reports/report-1/pdf/signed-url")).toBe(2);
  });

  it("uses separate feedback entries for different filters and reuses equivalent filters", async () => {
    const first = await api.getFeedbackMonitoring({ page: 1, rating: 5 });
    const equivalent = await api.getFeedbackMonitoring({ rating: 5, page: 1 });
    const otherPage = await api.getFeedbackMonitoring({ page: 2, rating: 5 });
    const otherRating = await api.getFeedbackMonitoring({ page: 1, rating: 4 });

    expect(equivalent).toEqual(first);
    expect(otherPage).not.toEqual(first);
    expect(otherRating).not.toEqual(first);
    expect(endpointRequestCount(fetchMock, feedbackPath)).toBe(3);
    expect(fetchMock.mock.calls.map(([url]) => new URL(url, "http://localhost").searchParams.toString()))
      .toEqual(["page=1&rating=5", "page=2&rating=5", "page=1&rating=4"]);
  });

  it("keeps citizen feedback requests outside the staff monitoring cache", async () => {
    const staffResult = await api.getFeedbackMonitoring({ page: 1 });
    const citizenResult = await api.getMyFeedback(1);
    await api.getMyFeedback(1);
    const cachedStaffResult = await api.getFeedbackMonitoring({ page: 1 });

    expect(citizenResult).not.toEqual(staffResult);
    expect(cachedStaffResult).toEqual(staffResult);
    expect(endpointRequestCount(fetchMock, feedbackPath)).toBe(2);
  });

  it.each(cacheCases)("$name does not cache failed GET responses", async (cache) => {
    fetchResponder = async () => jsonResponse({ message: "Server error" }, 500);
    await expect(cache.read(api)).rejects.toThrow();

    fetchResponder = async () => ({ recovered: true });
    await expect(cache.read(api)).resolves.toEqual({ recovered: true });
    await expect(cache.read(api)).resolves.toEqual({ recovered: true });
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(cacheCases)("$name keeps cached values isolated by authenticated user", async (cache) => {
    const userOne = await cache.read(api);
    authState.userId = "user-2";
    const userTwo = await cache.read(api);
    authState.userId = "user-1";
    const userOneAgain = await cache.read(api);

    expect(userTwo).not.toEqual(userOne);
    expect(userOneAgain).toEqual(userOne);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(cacheCases)("$name keeps pending requests isolated by authenticated user", async (cache) => {
    const responses = [deferred(), deferred()];
    fetchResponder = () => responses[fetchMock.mock.calls.length - 1].promise;

    const userOneRequest = cache.read(api);
    await flushPromises();
    authState.userId = "user-2";
    const userTwoRequest = cache.read(api);
    await flushPromises();

    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
    responses[0].resolve({ user: "user-1" });
    responses[1].resolve({ user: "user-2" });
    await expect(Promise.all([userOneRequest, userTwoRequest])).resolves.toEqual([
      { user: "user-1" },
      { user: "user-2" },
    ]);
  });

  it.each(cacheCases)("$name bypasses cache when there is no authenticated user ID", async (cache) => {
    authState.userId = null;
    await cache.read(api);
    await cache.read(api);

    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])(
    "%s invalidates all three caches",
    async (event) => {
      await api.getStaffComplaintHistory(1);
      await api.getStaffReports();
      await api.getFeedbackMonitoring({ page: 1 });

      authState.authListener(event, null);

      await api.getStaffComplaintHistory(1);
      await api.getStaffReports();
      await api.getFeedbackMonitoring({ page: 1 });

      expect(endpointRequestCount(fetchMock, historyPath)).toBe(2);
      expect(endpointRequestCount(fetchMock, reportsPath)).toBe(2);
      expect(endpointRequestCount(fetchMock, feedbackPath)).toBe(2);
    }
  );

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])(
    "%s prevents pending responses from repopulating invalidated caches",
    async (event) => {
      const pendingResponses = new Map([
        [historyPath, deferred()],
        [reportsPath, deferred()],
        [feedbackPath, deferred()],
      ]);
      fetchResponder = async (url) => {
        const path = new URL(url, "http://localhost").pathname;
        const response = [...pendingResponses].find(([endpoint]) => path.endsWith(endpoint))?.[1];
        return response.promise;
      };

      const pendingReads = [
        api.getStaffComplaintHistory(1),
        api.getStaffReports(),
        api.getFeedbackMonitoring({ page: 1 }),
      ];
      await flushPromises();
      authState.authListener(event, null);
      pendingResponses.forEach((response) => response.resolve({ stale: true }));
      await Promise.all(pendingReads);

      fetchResponder = async (url) => ({ fresh: url });
      await api.getStaffComplaintHistory(1);
      await api.getStaffReports();
      await api.getFeedbackMonitoring({ page: 1 });

      expect(endpointRequestCount(fetchMock, historyPath)).toBe(2);
      expect(endpointRequestCount(fetchMock, reportsPath)).toBe(2);
      expect(endpointRequestCount(fetchMock, feedbackPath)).toBe(2);
    }
  );

  it.each(mutationCases)("successful $name invalidates only the approved caches", async (mutation) => {
    await api.getStaffComplaintHistory(1);
    await api.getStaffReports();
    await api.getFeedbackMonitoring({ page: 1 });

    await mutation.run(api);

    await api.getStaffComplaintHistory(1);
    await api.getStaffReports();
    await api.getFeedbackMonitoring({ page: 1 });

    expect(endpointRequestCount(fetchMock, historyPath))
      .toBe(mutation.invalidates.includes(historyPath) ? 2 : 1);
    expect(endpointRequestCount(fetchMock, reportsPath))
      .toBe(mutation.invalidates.includes(reportsPath) ? 2 : 1);
    expect(endpointRequestCount(fetchMock, feedbackPath))
      .toBe(mutation.invalidates.includes(feedbackPath) ? 2 : 1);
  });

  it.each(mutationCases)("failed $name does not invalidate cached responses", async (mutation) => {
    await api.getStaffComplaintHistory(1);
    await api.getStaffReports();
    await api.getFeedbackMonitoring({ page: 1 });

    fetchResponder = async (_url, options) => options.method
      ? jsonResponse({ message: "Mutation failed" }, 500)
      : ({ unchanged: true });
    await expect(mutation.run(api)).rejects.toThrow();

    await api.getStaffComplaintHistory(1);
    await api.getStaffReports();
    await api.getFeedbackMonitoring({ page: 1 });

    expect(endpointRequestCount(fetchMock, historyPath)).toBe(1);
    expect(endpointRequestCount(fetchMock, reportsPath)).toBe(1);
    expect(endpointRequestCount(fetchMock, feedbackPath)).toBe(1);
  });

  it("does not let mutation-invalidated pending responses repopulate the caches", async () => {
    const pendingResponses = new Map([
      [historyPath, deferred()],
      [reportsPath, deferred()],
      [feedbackPath, deferred()],
    ]);
    fetchResponder = async (url, options) => {
      if (options.method) return { mutation: true };
      const path = new URL(url, "http://localhost").pathname;
      const response = [...pendingResponses].find(([endpoint]) => path.endsWith(endpoint))?.[1];
      return response.promise;
    };

    const pendingReads = [
      api.getStaffComplaintHistory(1),
      api.getStaffReports(),
      api.getFeedbackMonitoring({ page: 1 }),
    ];
    await flushPromises();
    expect(endpointRequestCount(fetchMock, historyPath)).toBe(1);
    expect(endpointRequestCount(fetchMock, reportsPath)).toBe(1);
    expect(endpointRequestCount(fetchMock, feedbackPath)).toBe(1);

    await api.reviewComplaint("complaint-1", "accepted");
    pendingResponses.forEach((response) => response.resolve({ stale: true }));
    await Promise.all(pendingReads);

    fetchResponder = async (url) => ({ fresh: url });
    await api.getStaffComplaintHistory(1);
    await api.getStaffReports();
    await api.getFeedbackMonitoring({ page: 1 });

    expect(endpointRequestCount(fetchMock, historyPath)).toBe(2);
    expect(endpointRequestCount(fetchMock, reportsPath)).toBe(2);
    expect(endpointRequestCount(fetchMock, feedbackPath)).toBe(2);
  });
});

const citizenCacheCases = [
  {
    name: "citizen complaint page",
    path: "/complaints",
    read: (options) => api.getCitizenComplaints(1, options),
  },
  {
    name: "citizen feedback page",
    path: "/feedback",
    read: (options) => api.getMyFeedback(1, options),
  },
  {
    name: "eligible feedback complaints",
    path: "/feedback/eligible-complaints",
    read: (options) => api.getEligibleFeedbackComplaints(options),
  },
];

describe("citizen cache-first responses", () => {
  it.each(citizenCacheCases)("$name caches successful responses across remounts", async (cache) => {
    const first = await cache.read();
    const returnedToModule = await cache.read();

    expect(returnedToModule).toEqual(first);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);
  });

  it.each(citizenCacheCases)("$name expires after 10 seconds", async (cache) => {
    const first = await cache.read();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(await cache.read()).toEqual(first);
    await vi.advanceTimersByTimeAsync(1);

    await cache.read();
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(citizenCacheCases)("$name deduplicates concurrent identical requests", async (cache) => {
    const response = deferred();
    fetchResponder = () => response.promise;

    const first = cache.read();
    const concurrent = cache.read();
    await flushPromises();
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);

    response.resolve({ shared: true });
    await expect(Promise.all([first, concurrent])).resolves.toEqual([
      cache.name === "eligible feedback complaints" ? [] : { shared: true },
      cache.name === "eligible feedback complaints" ? [] : { shared: true },
    ]);
  });

  it.each(citizenCacheCases)("$name does not cache failed responses", async (cache) => {
    fetchResponder = async () => jsonResponse({ message: "Server error" }, 500);
    await expect(cache.read()).rejects.toThrow();

    fetchResponder = async () => cache.name === "eligible feedback complaints"
      ? ({ data: [{ recovered: true }] })
      : ({ recovered: true });
    const expected = cache.name === "eligible feedback complaints"
      ? [{ recovered: true }]
      : { recovered: true };
    await expect(cache.read()).resolves.toEqual(expected);
    await expect(cache.read()).resolves.toEqual(expected);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(citizenCacheCases)("$name isolates cached responses by citizen", async (cache) => {
    const firstCitizen = await cache.read();
    authState.userId = "user-2";
    const secondCitizen = await cache.read();
    authState.userId = "user-1";

    expect(await cache.read()).toEqual(firstCitizen);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
    if (cache.name !== "eligible feedback complaints") {
      expect(secondCitizen).not.toEqual(firstCitizen);
    }
  });

  it("keeps complaint and feedback pagination entries separate", async () => {
    await api.getCitizenComplaints(1);
    await api.getCitizenComplaints(2);
    await api.getCitizenComplaints(1);
    await api.getMyFeedback(1);
    await api.getMyFeedback(2);
    await api.getMyFeedback(1);

    expect(endpointRequestCount(fetchMock, "/complaints")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/feedback")).toBe(2);
    expect(fetchMock.mock.calls.map(([url]) => new URL(url, "http://localhost").searchParams.get("page")))
      .toEqual(["1", "2", "1", "2"]);
  });

  it.each(citizenCacheCases)("$name supports explicit force refresh", async (cache) => {
    await cache.read();
    await cache.read({ forceRefresh: true });
    await cache.read();

    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])(
    "%s clears citizen response caches",
    async (event) => {
      await api.getCitizenComplaints(1);
      await api.getMyFeedback(1);
      await api.getEligibleFeedbackComplaints();

      authState.authListener(event, null);

      await api.getCitizenComplaints(1);
      await api.getMyFeedback(1);
      await api.getEligibleFeedbackComplaints();

      expect(endpointRequestCount(fetchMock, "/complaints")).toBe(2);
      expect(endpointRequestCount(fetchMock, "/feedback")).toBe(2);
      expect(endpointRequestCount(fetchMock, "/feedback/eligible-complaints")).toBe(2);
    }
  );

  it("createComplaint invalidates citizen complaint pages only after success", async () => {
    await api.getCitizenComplaints(1);
    await api.getCitizenComplaints(2);
    await api.getMyFeedback(1);
    await api.getEligibleFeedbackComplaints();

    await api.createComplaint({
      barangay_id: "barangay-1",
      category_id: "category-1",
      title: "Road damage",
      description: "A damaged road needs attention.",
    });

    await api.getCitizenComplaints(1);
    await api.getCitizenComplaints(2);
    await api.getMyFeedback(1);
    await api.getEligibleFeedbackComplaints();

    expect(endpointRequestCount(fetchMock, "/complaints")).toBe(4);
    expect(endpointRequestCount(fetchMock, "/feedback")).toBe(1);
    expect(endpointRequestCount(fetchMock, "/feedback/eligible-complaints")).toBe(1);
  });

  it("successful feedback submission invalidates citizen feedback, eligibility, and staff monitoring caches", async () => {
    await api.getMyFeedback(1);
    await api.getEligibleFeedbackComplaints();
    await api.getFeedbackMonitoring({ page: 1 });

    await api.submitCitizenFeedback("complaint-1", 5, "Good service.");

    await api.getMyFeedback(1);
    await api.getEligibleFeedbackComplaints();
    await api.getFeedbackMonitoring({ page: 1 });

    expect(endpointRequestCount(fetchMock, "/feedback")).toBe(4);
    expect(endpointRequestCount(fetchMock, "/feedback/eligible-complaints")).toBe(2);
  });

  it("failed citizen mutations preserve valid cached responses", async () => {
    await api.getCitizenComplaints(1);
    await api.getMyFeedback(1);
    await api.getEligibleFeedbackComplaints();

    fetchResponder = async (_url, options) => options.method
      ? jsonResponse({ message: "Mutation failed" }, 500)
      : ({ stillCached: true });
    await expect(api.createComplaint({
      barangay_id: "barangay-1",
      category_id: "category-1",
      title: "Road damage",
      description: "A damaged road needs attention.",
    })).rejects.toThrow();
    await expect(api.submitCitizenFeedback("complaint-1", 5, "Good service."))
      .rejects.toThrow();

    await api.getCitizenComplaints(1);
    await api.getMyFeedback(1);
    await api.getEligibleFeedbackComplaints();

    expect(endpointRequestCount(fetchMock, "/complaints")).toBe(1);
    expect(endpointRequestCount(fetchMock, "/feedback")).toBe(1);
    expect(endpointRequestCount(fetchMock, "/feedback/eligible-complaints")).toBe(1);
  });

  it("does not let a pending response repopulate after successful complaint creation", async () => {
    const staleResponse = deferred();
    fetchResponder = async (_url, options) => options.method
      ? ({ created: true })
      : staleResponse.promise;

    const pendingRead = api.getCitizenComplaints(1);
    await flushPromises();
    await api.createComplaint({
      barangay_id: "barangay-1",
      category_id: "category-1",
      title: "Road damage",
      description: "A damaged road needs attention.",
    });
    staleResponse.resolve({ stale: true });
    await pendingRead;

    fetchResponder = async () => ({ fresh: true });
    await expect(api.getCitizenComplaints(1)).resolves.toEqual({ fresh: true });
    expect(endpointRequestCount(fetchMock, "/complaints")).toBe(2);
  });

  it("does not let pending feedback responses repopulate after successful feedback submission", async () => {
    const staleFeedback = deferred();
    const staleEligible = deferred();
    fetchResponder = async (url, options) => {
      if (options.method) return { submitted: true };
      return new URL(url, "http://localhost").pathname.endsWith("eligible-complaints")
        ? staleEligible.promise
        : staleFeedback.promise;
    };

    const pendingFeedback = api.getMyFeedback(1);
    const pendingEligible = api.getEligibleFeedbackComplaints();
    await flushPromises();
    await api.submitCitizenFeedback("complaint-1", 5, "Good service.");
    staleFeedback.resolve({ stale: true });
    staleEligible.resolve({ data: [{ stale: true }] });
    await Promise.all([pendingFeedback, pendingEligible]);

    fetchResponder = async () => ({ fresh: true, data: [{ fresh: true }] });
    await expect(api.getMyFeedback(1)).resolves.toEqual({ fresh: true, data: [{ fresh: true }] });
    await expect(api.getEligibleFeedbackComplaints()).resolves.toEqual([{ fresh: true }]);
    expect(endpointRequestCount(fetchMock, "/feedback")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/feedback/eligible-complaints")).toBe(2);
  });

  it("keeps citizen feedback cache separate from staff monitoring cache", async () => {
    const staffFirst = await api.getFeedbackMonitoring({ page: 1 });
    const citizenFirst = await api.getMyFeedback(1);
    await api.submitCitizenFeedback("complaint-1", 5, "Good service.");

    const staffAfterMutation = await api.getFeedbackMonitoring({ page: 1 });
    const citizenAfterMutation = await api.getMyFeedback(1);

    expect(staffAfterMutation).not.toEqual(staffFirst);
    expect(citizenAfterMutation).not.toEqual(citizenFirst);
    expect(endpointRequestCount(fetchMock, "/feedback")).toBe(4);
  });
});

const barangayCacheCases = [
  {
    name: "assigned complaints",
    path: "/barangay/complaints",
    read: (...args) => api.getBarangayHeadComplaints(
      args[0] ?? 1,
      args[2] ?? args[1] ?? {}
    ),
  },
  {
    name: "complaint history",
    path: "/barangay/complaints/history",
    read: (page = 1, status = "all", options = {}) =>
      api.getBarangayComplaintHistory(page, status, options),
  },
];

const barangayMutationCases = [
  {
    name: "startBarangayHeadWork",
    invalidates: ["assigned", "history"],
    run: () => api.startBarangayHeadWork("complaint-1"),
  },
  {
    name: "Barangay requestComplaintEscalation",
    invalidates: ["assigned", "history"],
    run: () => api.requestComplaintEscalation(
      "complaint-1",
      "department-1",
      "Request department assistance."
    ),
  },
  {
    name: "Department Head requestComplaintEscalation",
    invalidates: [],
    run: () => api.requestComplaintEscalation(
      "complaint-1",
      null,
      "Request external assistance.",
      "Regional Office"
    ),
  },
  {
    name: "routeComplaint",
    invalidates: ["assigned", "history"],
    run: () => api.routeComplaint(
      "complaint-1",
      "assignee-1",
      "Route to the responsible handler."
    ),
  },
  {
    name: "reviewComplaint",
    invalidates: ["history"],
    run: () => api.reviewComplaint("complaint-1", "accepted", "barangay"),
  },
  {
    name: "reviewStaffEscalation",
    invalidates: ["assigned", "history"],
    run: () => api.reviewStaffEscalation("escalation-1", {
      decision: "accepted",
      review_comment: "Approved and routed to the department.",
    }),
  },
  {
    name: "approved reviewResolution",
    invalidates: ["assigned", "history"],
    run: () => api.reviewResolution("resolution-1", "approved"),
  },
  {
    name: "returned reviewResolution",
    invalidates: [],
    run: () => api.reviewResolution(
      "resolution-1",
      "returned",
      "Please provide additional evidence."
    ),
  },
  {
    name: "submitComplaintResolution",
    invalidates: [],
    run: () => api.submitComplaintResolution(
      "complaint-1",
      "The work has been completed successfully.",
      "before.jpg",
      "2026-01-01",
      []
    ),
  },
];

async function loadBarangayCacheVariants() {
  await api.getBarangayHeadComplaints(1);
  await api.getBarangayHeadComplaints(2);
  await api.getBarangayComplaintHistory(1, "all");
  await api.getBarangayComplaintHistory(2, "in_progress");
}

async function rereadBarangayCacheVariants() {
  await api.getBarangayHeadComplaints(1);
  await api.getBarangayHeadComplaints(2);
  await api.getBarangayComplaintHistory(1, "all");
  await api.getBarangayComplaintHistory(2, "in_progress");
}

describe("Barangay Head cache-first responses", () => {
  it.each(barangayCacheCases)("$name caches successful responses across remounts", async (cache) => {
    const first = await cache.read();
    const returnedToModule = await cache.read();

    expect(returnedToModule).toEqual(first);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);
  });

  it.each(barangayCacheCases)("$name expires at 10 seconds", async (cache) => {
    const first = await cache.read();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(await cache.read()).toEqual(first);
    await vi.advanceTimersByTimeAsync(1);
    await cache.read();

    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it("separates assigned complaint pages and history pages/status filters", async () => {
    await api.getBarangayHeadComplaints(1);
    await api.getBarangayHeadComplaints(2);
    await api.getBarangayHeadComplaints(1);

    await api.getBarangayComplaintHistory(1, "all");
    await api.getBarangayComplaintHistory(1, "accepted");
    await api.getBarangayComplaintHistory(2, "all");
    await api.getBarangayComplaintHistory(1, "all");

    expect(endpointRequestCount(fetchMock, "/barangay/complaints")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/barangay/complaints/history")).toBe(3);
  });

  it("uses one history cache identity for omitted status and all", async () => {
    const omittedStatus = await api.getBarangayComplaintHistory(1);
    const allStatus = await api.getBarangayComplaintHistory(1, "all");

    expect(allStatus).toEqual(omittedStatus);
    expect(endpointRequestCount(fetchMock, "/barangay/complaints/history")).toBe(1);
    expect(new URL(fetchMock.mock.calls[0][0], "http://localhost").search).toBe("?page=1");
  });

  it.each(barangayCacheCases)("$name isolates cached responses by authenticated user", async (cache) => {
    const userOne = await cache.read();
    authState.userId = "user-2";
    const userTwo = await cache.read();
    authState.userId = "user-1";

    expect(userTwo).not.toEqual(userOne);
    expect(await cache.read()).toEqual(userOne);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(barangayCacheCases)("$name deduplicates concurrent identical requests", async (cache) => {
    const response = deferred();
    fetchResponder = () => response.promise;

    const first = cache.read();
    const concurrent = cache.read();
    await flushPromises();
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);

    response.resolve({ shared: true });
    await expect(Promise.all([first, concurrent])).resolves.toEqual([
      { shared: true },
      { shared: true },
    ]);
  });

  it.each(barangayCacheCases)("$name does not cache failed GET responses", async (cache) => {
    fetchResponder = async () => jsonResponse({ message: "Server error" }, 500);
    await expect(cache.read()).rejects.toThrow();

    fetchResponder = async () => ({ recovered: true });
    await expect(cache.read()).resolves.toEqual({ recovered: true });
    await expect(cache.read()).resolves.toEqual({ recovered: true });
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(barangayCacheCases)("$name bypasses a valid cache on force refresh", async (cache) => {
    await cache.read();
    await cache.read(1, "all", { forceRefresh: true });
    await cache.read();

    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(barangayCacheCases)("$name force refresh supersedes pending work safely", async (cache) => {
    const staleResponse = deferred();
    let getCount = 0;
    fetchResponder = async () => {
      getCount += 1;
      return getCount === 1 ? staleResponse.promise : { fresh: true };
    };

    const oldRequest = cache.read();
    await flushPromises();
    const forcedRequest = cache.read(1, "all", { forceRefresh: true });
    await expect(forcedRequest).resolves.toEqual({ fresh: true });

    staleResponse.resolve({ stale: true });
    await oldRequest;
    await expect(cache.read()).resolves.toEqual({ fresh: true });
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])(
    "%s clears both Barangay Head caches and pending maps",
    async (event) => {
      await loadBarangayCacheVariants();
      authState.authListener(event, null);
      await rereadBarangayCacheVariants();

      expect(endpointRequestCount(fetchMock, "/barangay/complaints")).toBe(4);
      expect(endpointRequestCount(fetchMock, "/barangay/complaints/history")).toBe(4);
    }
  );

  it.each(barangayMutationCases)("successful $name invalidates exactly its relevant cache", async (mutation) => {
    await loadBarangayCacheVariants();
    await mutation.run();
    await rereadBarangayCacheVariants();

    const expectedAssignedRequests = mutation.invalidates.includes("assigned") ? 4 : 2;
    const expectedHistoryRequests = mutation.invalidates.includes("history") ? 4 : 2;
    expect(endpointRequestCount(fetchMock, "/barangay/complaints")).toBe(expectedAssignedRequests);
    expect(endpointRequestCount(fetchMock, "/barangay/complaints/history")).toBe(expectedHistoryRequests);
  });

  it.each(barangayMutationCases)("failed $name preserves Barangay Head cache entries", async (mutation) => {
    await loadBarangayCacheVariants();
    fetchResponder = async (_url, options) => options.method
      ? jsonResponse({ message: "Mutation failed" }, 500)
      : ({ unchanged: true });

    await expect(mutation.run()).rejects.toThrow();
    await rereadBarangayCacheVariants();

    expect(endpointRequestCount(fetchMock, "/barangay/complaints")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/barangay/complaints/history")).toBe(2);
  });

  it("does not let an invalidated pending response repopulate either cache", async () => {
    const staleAssigned = deferred();
    const staleHistory = deferred();
    fetchResponder = async (url, options) => {
      if (options.method) return { changed: true };
      return new URL(url, "http://localhost").pathname.endsWith("/history")
        ? staleHistory.promise
        : staleAssigned.promise;
    };

    const pendingAssigned = api.getBarangayHeadComplaints(1);
    const pendingHistory = api.getBarangayComplaintHistory(1, "all");
    await flushPromises();
    await api.startBarangayHeadWork("complaint-1");
    staleAssigned.resolve({ stale: true });
    staleHistory.resolve({ stale: true });
    await Promise.all([pendingAssigned, pendingHistory]);

    fetchResponder = async () => ({ fresh: true });
    await expect(api.getBarangayHeadComplaints(1)).resolves.toEqual({ fresh: true });
    await expect(api.getBarangayComplaintHistory(1, "all")).resolves.toEqual({ fresh: true });
    expect(endpointRequestCount(fetchMock, "/barangay/complaints")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/barangay/complaints/history")).toBe(2);
  });
});

const departmentCacheCases = [
  { name: "Department Head monitoring", path: "/department/monitoring", ttl: 10_000, read: (options) => api.getDepartmentMonitoring(1, options) },
  { name: "Department Head complaints", path: "/department/complaints", ttl: 10_000, read: (options) => api.getDepartmentHeadComplaints(1, options) },
  { name: "Department personnel directory", path: "/department/personnel", ttl: 30_000, read: (options) => api.getDepartmentPersonnel(options) },
  { name: "Department Personnel assignments", path: "/department/personnel/complaints", ttl: 10_000, read: (options) => api.getDepartmentPersonnelComplaints(1, options) },
];

describe("Department Head and Department Personnel cache-first responses", () => {
  it.each(departmentCacheCases)("$name reuses a successful response across remounts", async (cache) => {
    const initial = await cache.read();
    expect(await cache.read()).toEqual(initial);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);
  });

  it.each(departmentCacheCases)("$name expires at its approved TTL", async (cache) => {
    const initial = await cache.read();
    await vi.advanceTimersByTimeAsync(cache.ttl - 1);
    expect(await cache.read()).toEqual(initial);
    await vi.advanceTimersByTimeAsync(1);
    await cache.read();
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it("separates pages and reuses Department Head monitoring page 1", async () => {
    await api.getDepartmentMonitoring(1); // Dashboard
    await api.getDepartmentMonitoring(1); // Monitoring page
    await api.getDepartmentMonitoring(2);
    await api.getDepartmentHeadComplaints(1);
    await api.getDepartmentHeadComplaints(2);
    await api.getDepartmentPersonnelComplaints(1);
    await api.getDepartmentPersonnelComplaints(2);

    expect(endpointRequestCount(fetchMock, "/department/monitoring")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/department/complaints")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/department/personnel/complaints")).toBe(2);
  });

  it("keeps Department Head and Department Personnel response namespaces isolated", async () => {
    await api.getDepartmentHeadComplaints(1);
    await api.getDepartmentPersonnelComplaints(1);
    await api.getDepartmentHeadComplaints(1);
    await api.getDepartmentPersonnelComplaints(1);

    expect(endpointRequestCount(fetchMock, "/department/complaints")).toBe(1);
    expect(endpointRequestCount(fetchMock, "/department/personnel/complaints")).toBe(1);
  });

  it.each(departmentCacheCases)("$name isolates entries by authenticated user", async (cache) => {
    if (cache.name === "Department personnel directory") {
      fetchResponder = async () => ({
        data: [{ id: authState.userId }],
      });
    }
    const firstUser = await cache.read();
    authState.userId = "user-2";
    const secondUser = await cache.read();
    authState.userId = "user-1";

    expect(secondUser).not.toEqual(firstUser);
    expect(await cache.read()).toEqual(firstUser);
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(departmentCacheCases)("$name deduplicates concurrent identical requests", async (cache) => {
    const response = deferred();
    fetchResponder = () => response.promise;
    const one = cache.read();
    const two = cache.read();
    await flushPromises();
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(1);
    response.resolve({ shared: true });
    await expect(Promise.all([one, two])).resolves.toEqual([
      cache.name === "Department personnel directory" ? [] : { shared: true },
      cache.name === "Department personnel directory" ? [] : { shared: true },
    ]);
  });

  it.each(departmentCacheCases)("$name does not cache failed responses", async (cache) => {
    fetchResponder = async () => jsonResponse({ message: "Server error" }, 500);
    await expect(cache.read()).rejects.toThrow();
    fetchResponder = async () => ({ recovered: true });
    await cache.read();
    await cache.read();
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it.each(departmentCacheCases)("$name force refreshes and protects newer pending work", async (cache) => {
    await cache.read();
    const older = deferred();
    let getCount = 0;
    fetchResponder = async () => {
      getCount += 1;
      return getCount === 1 ? older.promise : { fresh: true };
    };
    const oldRequest = cache.read({ forceRefresh: true });
    await flushPromises();
    const newRequest = cache.read({ forceRefresh: true });
    await expect(newRequest).resolves.toEqual(
      cache.name === "Department personnel directory" ? [] : { fresh: true }
    );
    older.resolve({ stale: true });
    await oldRequest;
    await expect(cache.read()).resolves.toEqual(
      cache.name === "Department personnel directory" ? [] : { fresh: true }
    );
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(3);
  });

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])("%s clears Phase 3 caches", async (event) => {
    for (const cache of departmentCacheCases) await cache.read();
    authState.authListener(event, null);
    for (const cache of departmentCacheCases) await cache.read();
    for (const cache of departmentCacheCases) {
      expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
    }
  });

  it("invalidates only the current Department Head's assignment-related entries after success", async () => {
    await api.getDepartmentMonitoring(1);
    await api.getDepartmentHeadComplaints(1);
    await api.getDepartmentPersonnel();
    await api.assignComplaintToPersonnel("complaint-1", "personnel-1", "Assignment reason.");
    await api.getDepartmentMonitoring(1);
    await api.getDepartmentHeadComplaints(1);
    await api.getDepartmentPersonnel();
    expect(endpointRequestCount(fetchMock, "/department/monitoring")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/department/complaints")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/department/personnel")).toBe(1);
  });

  it("invalidates only the current Department Personnel assignments after work starts", async () => {
    await api.getDepartmentPersonnelComplaints(1);
    await api.startDepartmentPersonnelWork("complaint-1");
    await api.getDepartmentPersonnelComplaints(1);
    expect(endpointRequestCount(fetchMock, "/department/personnel/complaints")).toBe(2);
  });

  it("invalidates Department Head monitoring after its escalation mutations", async () => {
    await api.getDepartmentMonitoring(1);
    await api.requestComplaintEscalation("complaint-1", null, "Reason long enough.", "Regional Office");
    await api.getDepartmentMonitoring(1);
    await api.recordDepartmentEscalationOutcome("escalation-1", "Outcome long enough.");
    await api.getDepartmentMonitoring(1);
    expect(endpointRequestCount(fetchMock, "/department/monitoring")).toBe(3);
  });

  it("preserves cache on failed mutations and does not invalidate another user's cache", async () => {
    await api.getDepartmentMonitoring(1);
    fetchResponder = async (_url, options) => options.method
      ? jsonResponse({ message: "Mutation failed" }, 500)
      : ({ unchanged: true });
    await expect(api.recordDepartmentEscalationOutcome("escalation-1", "Outcome long enough."))
      .rejects.toThrow();
    await api.getDepartmentMonitoring(1);
    expect(endpointRequestCount(fetchMock, "/department/monitoring")).toBe(1);

    fetchResponder = async (_url, options) => options.method
      ? ({ success: true })
      : ({ request: fetchMock.mock.calls.length, user: authState.userId });
    authState.userId = "user-2";
    await api.getDepartmentMonitoring(1);
    await api.recordDepartmentEscalationOutcome("escalation-2", "Outcome long enough.");
    authState.userId = "user-1";
    await api.getDepartmentMonitoring(1);
    expect(endpointRequestCount(fetchMock, "/department/monitoring")).toBe(2);
  });

  it.each(departmentCacheCases)("$name cannot be repopulated by superseded pending work", async (cache) => {
    const stale = deferred();
    let getCount = 0;
    fetchResponder = async () => {
      getCount += 1;
      return getCount === 1 ? stale.promise : { fresh: true };
    };
    const previous = cache.read();
    await flushPromises();
    const refreshed = cache.read({ forceRefresh: true });
    await refreshed;
    stale.resolve({ stale: true });
    await previous;
    await expect(cache.read()).resolves.toEqual(
      cache.name === "Department personnel directory" ? [] : { fresh: true }
    );
    expect(endpointRequestCount(fetchMock, cache.path)).toBe(2);
  });

  it("invalidated pending assignment responses cannot repopulate Department Head or Personnel caches", async () => {
    const staleHead = deferred();
    fetchResponder = async (url, options) => {
      if (options.method) return { assigned: true };
      return staleHead.promise;
    };

    const pendingHead = api.getDepartmentHeadComplaints(1);
    const pendingMonitoring = api.getDepartmentMonitoring(1);
    await flushPromises();
    await api.assignComplaintToPersonnel("complaint-1", "personnel-1", "Assignment reason.");
    staleHead.resolve({ stale: true });
    await Promise.all([pendingHead, pendingMonitoring]);

    fetchResponder = async () => ({ fresh: true });
    await api.getDepartmentHeadComplaints(1);
    await api.getDepartmentMonitoring(1);
    expect(endpointRequestCount(fetchMock, "/department/complaints")).toBe(2);
    expect(endpointRequestCount(fetchMock, "/department/monitoring")).toBe(2);
  });

  it("invalidated pending personnel assignments cannot repopulate after work starts", async () => {
    const stale = deferred();
    fetchResponder = async (_url, options) => options.method
      ? ({ started: true })
      : stale.promise;
    const pending = api.getDepartmentPersonnelComplaints(1);
    await flushPromises();
    await api.startDepartmentPersonnelWork("complaint-1");
    stale.resolve({ stale: true });
    await pending;

    fetchResponder = async () => ({ fresh: true });
    await api.getDepartmentPersonnelComplaints(1);
    expect(endpointRequestCount(fetchMock, "/department/personnel/complaints")).toBe(2);
  });

  it.each(["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"])("%s invalidates pending Phase 3 responses", async (event) => {
    const stale = deferred();
    fetchResponder = () => stale.promise;
    const pending = api.getDepartmentMonitoring(1);
    await flushPromises();
    authState.authListener(event, null);
    fetchResponder = async () => ({ fresh: true });
    await api.getDepartmentMonitoring(1);
    stale.resolve({ stale: true });
    await pending;
    await expect(api.getDepartmentMonitoring(1)).resolves.toEqual({ fresh: true });
    expect(endpointRequestCount(fetchMock, "/department/monitoring")).toBe(2);
  });
});
