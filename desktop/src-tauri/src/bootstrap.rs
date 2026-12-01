use std::fs;
use tauri::Manager;
use rusqlite::{Connection, OpenFlags};

#[tauri::command]
pub fn read_first_admin_token(app: tauri::AppHandle) -> Result<String, String> {
    if !cfg!(mb_gestao_native_mode) {
        return Err("O token automático só está disponível na instalação SQLite nativa.".into());
    }
    let data_dir = app.path().app_data_dir()
        .map_err(|e| format!("Diretório de dados indisponível: {e}"))?;
    let database_file = data_dir.join("mb-gestao.db");
    if !database_file.is_file() {
        return Err("Banco local ainda não foi inicializado.".into());
    }
    let database = Connection::open_with_flags(
        &database_file,
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    ).map_err(|e| format!("Não foi possível verificar o primeiro acesso: {e}"))?;
    let users: i64 = database.query_row("SELECT COUNT(*) FROM \"User\"", [], |row| row.get(0))
        .map_err(|e| format!("Não foi possível verificar o administrador inicial: {e}"))?;
    drop(database);
    if users > 0 {
        return Err("O sistema já possui administrador cadastrado.".into());
    }
    let env_text = fs::read_to_string(data_dir.join(".env"))
        .map_err(|e| format!("Configuração local indisponível: {e}"))?;
    let token = env_text.lines()
        .find_map(|line| line.strip_prefix("BOOTSTRAP_TOKEN="))
        .unwrap_or("")
        .trim();
    if token.len() < 32 {
        return Err("Token de inicialização ausente ou inválido na configuração local.".into());
    }
    Ok(token.to_string())
}
