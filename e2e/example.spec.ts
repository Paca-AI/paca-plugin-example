import {
	type APIRequestContext,
	expect,
	type Page,
	test,
} from "@playwright/test";
import {
	addProjectMember,
	authRequest,
	BASE_URL,
	cleanupProjectsByPrefix,
	cleanupUsersByPrefix,
	createProject,
	createUserWithPassword,
	newRunId,
	projectRoleIdByName,
	RESTRICTED_PASSWORD,
	signIn,
} from "../../tests/helpers/e2e-api";
import { createTask, openMcp, pluginUrl } from "../../tests/helpers/plugin";

const PLUGIN_ID = "com.paca.example";
const PREFIX = "E2E_EXAMPLE_";
const RUN_ID = newRunId();

const helloUrl = (projectId: string, path = "") =>
	pluginUrl(PLUGIN_ID, `/projects/${projectId}/hello${path}`);

async function seed(request: APIRequestContext, name: string) {
	await authRequest(request);
	const projectId = await createProject(request, `${PREFIX}${name}_${RUN_ID}`);
	const task = await createTask(request, projectId, `${PREFIX}task`);
	return { projectId, taskId: task.id };
}

/** The value shown beside `label` on one of the plugin's cards. */
const row = (page: Page, label: string) =>
	page.getByText(label, { exact: true }).locator("..").locator("code");

test.describe("Example plugin", () => {
	test.afterAll(async ({ request }) => {
		await cleanupProjectsByPrefix(request, PREFIX);
		await cleanupUsersByPrefix(request, PREFIX);
	});

	test("its task section creates, renames and deletes a message", async ({
		page,
		request,
	}) => {
		// Known bug: the frontend reads `.data.data` from pluginGet/pluginPost,
		// which the SDK already unwraps, so the card stays at 0 and "Patch last"
		// has no id. Remove this line once the frontend is fixed.
		test.fail();
		const { projectId, taskId } = await seed(request, "task");
		await signIn(page);
		await page.goto(`${BASE_URL}/projects/${projectId}/tasks/${taskId}`);
		await expect(row(page, "messages for task")).toHaveText("0");

		await page.getByRole("button", { name: "Create hello" }).click();
		await expect(row(page, "messages for task")).toHaveText("1");

		const renamed = page.waitForResponse(
			(r) => r.request().method() === "PATCH" && r.url().includes("/hello/"),
		);
		await page.getByRole("button", { name: "Patch last" }).click();
		expect((await renamed).status()).toBe(200);
		const listed = await request.get(helloUrl(projectId));
		expect(await listed.text()).toContain("Task Detail Updated");

		await page.getByRole("button", { name: "Delete last" }).click();
		await expect(row(page, "messages for task")).toHaveText("0");
	});

	test("its sidebar sections and settings tab read project data", async ({
		page,
		request,
	}) => {
		const { projectId } = await seed(request, "surfaces");
		await signIn(page);
		// The general section shows outside a project, the project one inside.
		await expect(page.getByText("Hello General Sidebar")).toBeVisible();
		await page.goto(`${BASE_URL}/projects/${projectId}/settings`);
		await expect(row(page, "project name")).toHaveText(
			`${PREFIX}surfaces_${RUN_ID}`,
		);
		await expect(row(page, "member count")).toHaveText("1");

		await page
			.getByRole("button", { name: "Plugin SDK Hello World" })
			.first()
			.click();
		await expect(page.getByText("Hello Project Settings")).toBeVisible();
		await expect(row(page, "top tasks")).toHaveText("1");
	});

	test("a viewer may read but not write, and does not see the settings tab", async ({
		page,
		request,
		playwright,
	}) => {
		const { projectId } = await seed(request, "viewer");
		const username = `${PREFIX}viewer_${RUN_ID}`;
		const userId = await createUserWithPassword(request, playwright, {
			username,
			fullName: "Example Viewer",
		});
		await addProjectMember(request, projectId, userId, [
			await projectRoleIdByName(request, projectId, "Viewer"),
		]);
		await signIn(page, username, RESTRICTED_PASSWORD);

		expect((await page.request.get(helloUrl(projectId))).status()).toBe(200);
		const created = await page.request.post(helloUrl(projectId), {
			data: { name: "No" },
		});
		expect(created.status()).toBe(403);

		await page.goto(`${BASE_URL}/projects/${projectId}/settings`);
		await expect(
			page.getByRole("button", { name: "General" }).first(),
		).toBeVisible();
		await expect(page.getByText("Hello Project Settings")).toHaveCount(0);
	});

	test("counts created messages and resets the cached count", async ({
		request,
	}) => {
		const { projectId } = await seed(request, "stats");
		// The counter is shared by every project, so compare rather than assume.
		const stats = async () =>
			Number(
				(await (await request.get(helloUrl(projectId, "/stats"))).json()).data
					.created_count,
			);
		const before = await stats();
		const created = await request.post(helloUrl(projectId), {
			data: { name: "Counted" },
		});
		expect(created.status(), await created.text()).toBe(201);
		expect(await stats()).toBe(before + 1);
		await request.delete(helloUrl(projectId, "/stats/cache"));
		expect(await stats()).toBe(0);
	});

	test("the MCP tools create and list messages", async ({ request }) => {
		const { projectId } = await seed(request, "mcp");
		const mcp = await openMcp(request, `${PREFIX}key_${RUN_ID}`);
		try {
			const created = await mcp.callTool("example_create_hello_message", {
				projectId,
				name: "Agent",
			});
			expect(created.isError, JSON.stringify(created)).toBeFalsy();
			const listed = await mcp.callTool("example_list_hello_messages", {
				projectId,
			});
			expect(JSON.stringify(listed)).toContain("Agent");
		} finally {
			await mcp.close();
		}
	});
});
