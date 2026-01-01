// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { basename } from 'path';

type FavItem = [string, string];

const KeyFavoriteWorkspaces = 'finnworkspace.favorites';
const LabelNoKnownWorkspace = 'No known workspace';
const FavoritePersistFileName = 'favorites.json';

function pathExists(path: string): boolean {
	try
	{
		fs.accessSync(path, fs.constants.R_OK);
	} catch (err) {
		return false;
	}
	return true;
}

function getUserDataFolder(): string {
	return path.join(os.homedir(), '.config', 'finnworkspace');
}

function readSharedFavorites(): FavItem[] {
	const dir = getUserDataFolder();
	const file = path.join(dir, FavoritePersistFileName);
	try {
		if (!fs.existsSync(file)) return [];
		const raw = fs.readFileSync(file, { encoding: 'utf8' });
		const data = JSON.parse(raw) as FavItem[];
		if (Array.isArray(data)) return data;
	} catch (err) {
		// ignore and return empty
	}
	return [];
}

function writeSharedFavorites(favs: FavItem[]): void {
	const dir = getUserDataFolder();
	const file = path.join(dir, FavoritePersistFileName);
	try {
		fs.mkdirSync(dir, { recursive: true });
		const tmp = file + '.tmp';
		fs.writeFileSync(tmp, JSON.stringify(favs, null, 2), { encoding: 'utf8' });
		fs.renameSync(tmp, file);
	} catch (err) {
		// ignore write errors
	}
}

function getFavorites(context: vscode.ExtensionContext): FavItem[] {
	return readSharedFavorites();
}

function getProfileName(context: vscode.ExtensionContext): string {
	try {
		const storagePath = context.storageUri?.fsPath;
		if (storagePath) {
			const parts = storagePath.split(/\\|\//);
			const idx = parts.findIndex(p => p.toLowerCase() === 'profiles');
			if (idx >= 0 && parts.length > idx + 1) return parts[idx + 1];
		}
	} catch (err) {
		// ignore
	}
	try {
		return os.userInfo().username || 'profile';
	} catch {
		return 'profile';
	}
}

async function mergeOldFavorites(context: vscode.ExtensionContext) {
	const oldFavs = context.globalState.get(KeyFavoriteWorkspaces) as FavItem[] ?? [];
	if (!oldFavs || oldFavs.length === 0) return;

	const shared = readSharedFavorites();
	const profileName = getProfileName(context);

	for (const fav of oldFavs) {
		const [name, p] = fav;
		if (!p) continue;

		// skip if path already exists in shared
		if (shared.find(x => x[1] === p)) continue;

		let newName = name;
		// if name conflict, append (profileName)
		if (shared.find(x => x[0] === newName)) {
			newName = `${name} (${profileName})`;
			let counter = 1;
			while (shared.find(x => x[0] === newName)) {
				newName = `${name} (${profileName}) ${counter}`;
				counter += 1;
			}
		}
		shared.push([newName, p]);
	}

	writeSharedFavorites(shared);
	// clear old profile-scoped data
	try {
		await context.globalState.update(KeyFavoriteWorkspaces, []);
	} catch (err) {
		// ignore
	}
}

async function favoriteAdd(context: vscode.ExtensionContext) {
	let items: string[] = [];

	let favPaths = new Set<string>();
	let favs = getFavorites(context);
	for(let fav of favs) {
		favPaths.add(fav[1]);
	}

	const recentlyOpened: any = await vscode.commands.executeCommand('_workbench.getRecentlyOpened');
	for(let recentItem of recentlyOpened.workspaces) {
		if('workspace' in recentItem) {
			let path = recentItem.workspace.configPath.fsPath;
			if(favPaths.has(path)) continue;
			if(!pathExists(path)) continue;

			items.push(path);
		}
	}

	if(items.length == 0)
	{
		items.push(LabelNoKnownWorkspace);
	}

	let options: vscode.QuickPickOptions = {
		placeHolder: "Select the Workspace you want to add to Favorites:",
		canPickMany: false,
		ignoreFocusOut: true,
		matchOnDescription: true,
		matchOnDetail: true
	};

	let pickedWorkspacePath = await vscode.window.showQuickPick(items, options);
	if(!pickedWorkspacePath) return;
	if(!pathExists(pickedWorkspacePath)) return;

	let defaultWorkspaceName = basename(pickedWorkspacePath, ".code-workspace");
	const result = await vscode.window.showInputBox({
		value: defaultWorkspaceName,
		prompt: 'Please give a name to this workspace, this name is also used for filtering.'
	});
	if(!result) return;

	favs.push([result, pickedWorkspacePath]);
	writeSharedFavorites(favs);

	vscode.window.showInformationMessage('Workspace added to Favorites:\n' + pickedWorkspacePath);
}

async function favoriteRemove(context: vscode.ExtensionContext) {
	let items: vscode.QuickPickItem[] = [];

	let favs = getFavorites(context);
	for(let fav of favs) {
		let path: string = fav[1];

		let label = pathExists(path) ? fav[0] : fav[0] + ' (deleted)';

		items.push( {
			label: label,
			description: path,
		});
	};

	if(items.length == 0)
	{
		items.push( {
			label: LabelNoKnownWorkspace
		});
	}

	let options: vscode.QuickPickOptions = {
		placeHolder: "Select the Workspace you want to remove from Favorites:",
		canPickMany: false,
		ignoreFocusOut: true,
		matchOnDescription: true,
		matchOnDetail: true
	};

	let pickedItem = await vscode.window.showQuickPick(items, options);
	if(!pickedItem) return;
	if(pickedItem.label == LabelNoKnownWorkspace) return;

	const path = pickedItem.description ?? "";
	if(!path) return;

	favs = favs.filter( x => x[1] !== path);
	writeSharedFavorites(favs);

	vscode.window.showInformationMessage('Workspace removed from Favorites:\n' + path);
}

async function quickSwitch(context: vscode.ExtensionContext) {
	let items: vscode.QuickPickItem[] = [];

	let addedPaths = new Set<string>();

	let favs = getFavorites(context);
	for(let fav of favs) {
		let path: string = fav[1];
		addedPaths.add(path);

		if(!pathExists(path)) continue;

		items.push( {
			label: fav[0],
			description: path,
		});
	};

	const recentlyOpened: any = await vscode.commands.executeCommand('_workbench.getRecentlyOpened');
	let index: number = 0;
	for(let recentItem of recentlyOpened.workspaces) {
		if('workspace' in recentItem) {
			let path = recentItem.workspace.configPath.fsPath;

			if(addedPaths.has(path)) continue;
			addedPaths.add(path);
			if(!pathExists(path)) continue;

			index += 1;
			items.push( {
				label: "[Recent " + index + "]",
				description: path,
			});
		}
	}

	if(items.length == 0)
	{
		items.push( {
			label: LabelNoKnownWorkspace
		});
	}

	let options: vscode.QuickPickOptions = {
		placeHolder: "Select the Workspace you want to switch to:",
		canPickMany: false,
		ignoreFocusOut: true,
		matchOnDescription: true,
		matchOnDetail: true
	};

	let pickedItem = await vscode.window.showQuickPick(items, options);
	let path = pickedItem?.description ?? null;

	if(path && pathExists(path)) {
		// Update the fav list if the selected path is in Favorite
		function _move_to_front(path: string) {
			for(let idx=0; idx<favs.length; idx++) {
				let fav = favs[idx];
				if(fav[1] != path) continue;

				favs.splice(idx, 1);
				favs.splice(0, 0, fav);
				break;
			}
		}
		_move_to_front(path);
		_move_to_front(vscode.workspace.workspaceFile?.fsPath ?? "");
		writeSharedFavorites(favs);

		let workspaceUri = vscode.Uri.file(path);
		// Open the Workspace
		await vscode.commands.executeCommand('vscode.openFolder', workspaceUri);
	}
}

// this method is called when your extension is activated
// your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {
	// migrate any per-profile favorites into the shared cross-profile file
	try {
		mergeOldFavorites(context);
	} catch (err) {
		// ignore migration errors
	}

	context.subscriptions.push(vscode.commands.registerCommand('finnworkspace.favoriteAdd', () => {
		favoriteAdd(context);
	}));

	context.subscriptions.push(vscode.commands.registerCommand('finnworkspace.favoriteRemove', () => {
		favoriteRemove(context);
	}));

	context.subscriptions.push(vscode.commands.registerCommand('finnworkspace.quickSwitch', () => {
		quickSwitch(context);
	}));
}

// this method is called when your extension is deactivated
export function deactivate() {}
