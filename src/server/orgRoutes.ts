import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pool } from './db';
import { AuthRequest, authenticateToken, requireOrgContext } from './auth';

export const orgRouter = Router();

orgRouter.use(authenticateToken);
orgRouter.use(requireOrgContext);

const uploadsDir = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

function saveBase64MediaToFile(dataUrl: string, orgId: string): string {
  // Se já for uma URL pública/caminho salvo ou link externo, retorna como está
  if (!dataUrl || !dataUrl.startsWith('data:')) {
    return dataUrl;
  }

  const matches = dataUrl.match(/^data:([A-Za-z0-9-+\/]+);base64,(.+)$/);
  if (!matches || matches.length !== 3) {
    return dataUrl;
  }

  const mimeType = matches[1];
  const base64Data = matches[2];
  const buffer = Buffer.from(base64Data, 'base64');

  let ext = 'bin';
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) ext = 'jpg';
  else if (mimeType.includes('png')) ext = 'png';
  else if (mimeType.includes('gif')) ext = 'gif';
  else if (mimeType.includes('webp')) ext = 'webp';
  else if (mimeType.includes('mp4')) ext = 'mp4';
  else if (mimeType.includes('webm')) ext = 'webm';
  else if (mimeType.includes('quicktime') || mimeType.includes('mov')) ext = 'mov';

  const orgFolder = path.join(uploadsDir, orgId);
  if (!fs.existsSync(orgFolder)) {
    fs.mkdirSync(orgFolder, { recursive: true });
  }

  const filename = `${crypto.randomUUID()}.${ext}`;
  const filePath = path.join(orgFolder, filename);
  fs.writeFileSync(filePath, buffer);

  return `/uploads/${orgId}/${filename}`;
}

function removeUploadedFileIfLocal(mediaUrl?: string | null) {
  if (!mediaUrl || !mediaUrl.startsWith('/uploads/')) return;
  try {
    const rel = mediaUrl.replace(/^\/uploads\//, '');
    const fullPath = path.join(uploadsDir, rel);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  } catch (err) {
    console.warn('[Uploads] Aviso ao remover arquivo antigo:', err);
  }
}

// ============================================================================
// RESUMO DA ORGANIZAÇÃO (Dashboard Rápido)
// ============================================================================
orgRouter.get('/summary', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const [orgRes, studentsRes, exercisesRes, groupsRes, categoriesRes, studentGroupsRes] = await Promise.all([
      pool.query(`SELECT * FROM organizations WHERE id = $1`, [orgId]),
      pool.query(
        `SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE LOWER(group_name) = 'presencial')::int AS presencial,
          COUNT(*) FILTER (WHERE LOWER(group_name) = 'online')::int AS online
         FROM students WHERE organization_id = $1`,
        [orgId]
      ),
      pool.query(
        `SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE is_favorite = TRUE)::int AS favorites,
          COUNT(*) FILTER (WHERE media_type = 'photo_gif')::int AS photos,
          COUNT(*) FILTER (WHERE media_type = 'video')::int AS videos,
          COUNT(*) FILTER (WHERE media_type = 'youtube')::int AS youtube
         FROM exercises WHERE organization_id = $1`,
        [orgId]
      ),
      pool.query(`SELECT COUNT(*)::int AS total FROM muscle_groups WHERE organization_id = $1`, [orgId]),
      pool.query(`SELECT COUNT(*)::int AS total FROM exercise_categories WHERE organization_id = $1`, [orgId]),
      pool.query(
        `SELECT group_name, COUNT(*)::int AS count
         FROM students
         WHERE organization_id = $1
         GROUP BY group_name
         ORDER BY count DESC, group_name ASC`,
        [orgId]
      ),
    ]);

    res.json({
      organization: orgRes.rows[0] || null,
      students: studentsRes.rows[0],
      studentsByGroup: studentGroupsRes.rows,
      exercises: exercisesRes.rows[0],
      muscle_groups_count: groupsRes.rows[0].total,
      categories_count: categoriesRes.rows[0].total,
    });
  } catch (err) {
    console.error('[Org] Erro ao carregar resumo:', err);
    res.status(500).json({ error: 'Erro ao carregar resumo da organização.' });
  }
});

// ============================================================================
// 1. MÓDULO - GESTÃO DE ALUNOS
// ============================================================================

// 1.0 Grupos de Aluno (Por padrão: Presencial e Online + novos grupos criados)
orgRouter.get('/student-groups', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const result = await pool.query(
      `SELECT sg.*,
              (SELECT COUNT(*)::int FROM students s WHERE s.organization_id = sg.organization_id AND (s.group_id = sg.id OR LOWER(s.group_name) = LOWER(sg.name))) AS students_count
       FROM student_groups sg
       WHERE sg.organization_id = $1
       ORDER BY sg.name = 'Presencial' DESC, sg.name = 'Online' DESC, sg.name ASC`,
      [orgId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[StudentGroups] Erro ao listar grupos de alunos:', err);
    res.status(500).json({ error: 'Erro ao listar grupos de alunos.' });
  }
});

orgRouter.post('/student-groups', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Informe o nome do grupo.' });
    }

    const cleanName = name.trim();
    const existing = await pool.query(
      `SELECT * FROM student_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
      [orgId, cleanName]
    );
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'Já existe um grupo com este nome.' });
    }

    const id = crypto.randomUUID();
    const result = await pool.query(
      `INSERT INTO student_groups (id, organization_id, name)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [id, orgId, cleanName]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[StudentGroups] Erro ao criar grupo:', err);
    res.status(500).json({ error: 'Erro ao cadastrar grupo de alunos.' });
  }
});

function validateStudentBirthDate(raw: unknown): { value: string } | { error: string } {
  const str = typeof raw === 'string' ? raw.trim().split('T')[0] : '';
  if (!str) {
    return { error: 'A Data de Nascimento do aluno é obrigatória.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return { error: 'Informe uma Data de Nascimento válida.' };
  }
  const [y, m, d] = str.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return { error: 'Informe uma Data de Nascimento válida.' };
  }
  const todayStr = new Date().toISOString().split('T')[0];
  if (str > todayStr) {
    return { error: 'A Data de Nascimento não pode ser futura.' };
  }
  return { value: str };
}

// 1.1 Cadastro de Alunos
orgRouter.get('/students', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const result = await pool.query(
      `SELECT s.*,
              (SELECT COUNT(*)::int FROM student_workouts sw WHERE sw.student_id = s.id AND sw.organization_id = s.organization_id) AS workouts_count,
              (SELECT COUNT(*)::int FROM student_scheduled_workouts ssw WHERE ssw.student_id = s.id AND ssw.organization_id = s.organization_id) AS scheduled_workouts_count
       FROM students s
       WHERE s.organization_id = $1
       ORDER BY s.name ASC`,
      [orgId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[Students] Erro ao listar alunos:', err);
    res.status(500).json({ error: 'Erro ao listar alunos.' });
  }
});

orgRouter.post('/students', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const {
      name,
      document,
      phone,
      gender,
      birth_date,
      group_id,
      group_name,
      schedule_type,
      notes,
      email,
      zip_code,
      street,
      neighborhood,
      city,
      state,
      delivery_instructions,
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'O Nome do aluno é obrigatório.' });
    }
    if (!document || !document.trim()) {
      return res.status(400).json({ error: 'O CPF/CNPJ do aluno é obrigatório.' });
    }
    if (!phone || !phone.trim()) {
      return res.status(400).json({ error: 'O Telefone do aluno é obrigatório.' });
    }
    if (!gender || !['Masculino', 'Feminino', 'Outro'].includes(gender)) {
      return res.status(400).json({ error: 'Selecione um Gênero válido (Masculino, Feminino ou Outro).' });
    }
    const birthDateCheck = validateStudentBirthDate(birth_date);
    if ('error' in birthDateCheck) {
      return res.status(400).json({ error: birthDateCheck.error });
    }

    // Verificar limite de alunos da organização
    const orgRes = await pool.query(`SELECT max_students FROM organizations WHERE id = $1`, [orgId]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: 'Organização não encontrada.' });
    }
    const maxStudents = orgRes.rows[0].max_students ?? 100;

    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS total FROM students WHERE organization_id = $1`,
      [orgId]
    );
    if (countRes.rows[0].total >= maxStudents) {
      return res.status(400).json({
        error: `Limite de alunos atingido para esta organização (máx: ${maxStudents}).`,
      });
    }

    // Resolver group_id e group_name
    let resolvedGroupId: string | null = group_id || null;
    let resolvedGroupName: string = group_name ? group_name.trim() : '';

    if (resolvedGroupId) {
      const gRes = await pool.query(
        `SELECT id, name FROM student_groups WHERE id = $1 AND organization_id = $2`,
        [resolvedGroupId, orgId]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupName = gRes.rows[0].name;
      }
    } else if (resolvedGroupName) {
      const gRes = await pool.query(
        `SELECT id, name FROM student_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, resolvedGroupName]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupId = gRes.rows[0].id;
        resolvedGroupName = gRes.rows[0].name;
      } else {
        const newGroupId = crypto.randomUUID();
        await pool.query(
          `INSERT INTO student_groups (id, organization_id, name) VALUES ($1, $2, $3)`,
          [newGroupId, orgId, resolvedGroupName]
        );
        resolvedGroupId = newGroupId;
      }
    }

    if (!resolvedGroupName) {
      return res.status(400).json({ error: 'O Grupo do aluno é obrigatório.' });
    }

    const cleanScheduleType = schedule_type === 'sequence' ? 'sequence' : 'fixed_days';

    const id = crypto.randomUUID();
    const result = await pool.query(
      `INSERT INTO students (
        id, organization_id, name, document, phone, gender, birth_date, group_id, group_name, schedule_type,
        notes, email, zip_code, street, neighborhood, city, state, delivery_instructions
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
      RETURNING *`,
      [
        id,
        orgId,
        name.trim(),
        document.trim(),
        phone.trim(),
        gender,
        birthDateCheck.value,
        resolvedGroupId,
        resolvedGroupName,
        cleanScheduleType,
        notes || null,
        email || null,
        zip_code || null,
        street || null,
        neighborhood || null,
        city || null,
        state || null,
        delivery_instructions || null,
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[Students] Erro ao cadastrar aluno:', err);
    res.status(500).json({ error: 'Erro ao cadastrar aluno.' });
  }
});

orgRouter.put('/students/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    const {
      name,
      document,
      phone,
      gender,
      birth_date,
      group_id,
      group_name,
      schedule_type,
      notes,
      email,
      zip_code,
      street,
      neighborhood,
      city,
      state,
      delivery_instructions,
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'O Nome do aluno é obrigatório.' });
    }
    if (!document || !document.trim()) {
      return res.status(400).json({ error: 'O CPF/CNPJ do aluno é obrigatório.' });
    }
    if (!phone || !phone.trim()) {
      return res.status(400).json({ error: 'O Telefone do aluno é obrigatório.' });
    }
    if (!gender || !['Masculino', 'Feminino', 'Outro'].includes(gender)) {
      return res.status(400).json({ error: 'Selecione um Gênero válido (Masculino, Feminino ou Outro).' });
    }
    const birthDateCheck = validateStudentBirthDate(birth_date);
    if ('error' in birthDateCheck) {
      return res.status(400).json({ error: birthDateCheck.error });
    }

    let resolvedGroupId: string | null = group_id || null;
    let resolvedGroupName: string = group_name ? group_name.trim() : '';

    if (resolvedGroupId) {
      const gRes = await pool.query(
        `SELECT id, name FROM student_groups WHERE id = $1 AND organization_id = $2`,
        [resolvedGroupId, orgId]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupName = gRes.rows[0].name;
      }
    } else if (resolvedGroupName) {
      const gRes = await pool.query(
        `SELECT id, name FROM student_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, resolvedGroupName]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupId = gRes.rows[0].id;
        resolvedGroupName = gRes.rows[0].name;
      } else {
        const newGroupId = crypto.randomUUID();
        await pool.query(
          `INSERT INTO student_groups (id, organization_id, name) VALUES ($1, $2, $3)`,
          [newGroupId, orgId, resolvedGroupName]
        );
        resolvedGroupId = newGroupId;
      }
    }

    if (!resolvedGroupName) {
      return res.status(400).json({ error: 'O Grupo do aluno é obrigatório.' });
    }

    const cleanScheduleType = schedule_type === 'sequence' ? 'sequence' : 'fixed_days';

    const result = await pool.query(
      `UPDATE students SET
        name = $1, document = $2, phone = $3, gender = $4, birth_date = $5,
        group_id = $6, group_name = $7, schedule_type = $8, notes = $9, email = $10,
        zip_code = $11, street = $12, neighborhood = $13, city = $14, state = $15,
        delivery_instructions = $16, updated_at = NOW()
       WHERE id = $17 AND organization_id = $18
       RETURNING *`,
      [
        name.trim(),
        document.trim(),
        phone.trim(),
        gender,
        birthDateCheck.value,
        resolvedGroupId,
        resolvedGroupName,
        cleanScheduleType,
        notes || null,
        email || null,
        zip_code || null,
        street || null,
        neighborhood || null,
        city || null,
        state || null,
        delivery_instructions || null,
        id,
        orgId,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Aluno não encontrado.' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('[Students] Erro ao atualizar aluno:', err);
    res.status(500).json({ error: 'Erro ao atualizar aluno.' });
  }
});

orgRouter.delete('/students/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    await pool.query(`DELETE FROM students WHERE id = $1 AND organization_id = $2`, [id, orgId]);
    res.json({ message: 'Aluno excluído com sucesso.' });
  } catch (err) {
    console.error('[Students] Erro ao excluir aluno:', err);
    res.status(500).json({ error: 'Erro ao excluir aluno.' });
  }
});

// ============================================================================
// 2. MÓDULO - EXERCÍCIOS
// ============================================================================

// 2.1 Cadastro de Grupo Muscular
orgRouter.get('/muscle-groups', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const result = await pool.query(
      `SELECT mg.*,
              (SELECT COUNT(*)::int FROM exercises e WHERE e.muscle_group_id = mg.id) AS exercises_count
       FROM muscle_groups mg
       WHERE mg.organization_id = $1
       ORDER BY mg.name ASC`,
      [orgId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[MuscleGroups] Erro ao listar grupos musculares:', err);
    res.status(500).json({ error: 'Erro ao listar grupos musculares.' });
  }
});

orgRouter.post('/muscle-groups', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Informe o nome do grupo muscular.' });
    }

    const cleanName = name.trim();
    const dup = await pool.query(
      `SELECT id FROM muscle_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
      [orgId, cleanName]
    );
    if (dup.rows.length > 0) {
      return res.status(400).json({ error: 'Já existe um grupo muscular com este nome.' });
    }

    const id = crypto.randomUUID();
    const result = await pool.query(
      `INSERT INTO muscle_groups (id, organization_id, name)
       VALUES ($1, $2, $3)
       RETURNING *, 0 AS exercises_count`,
      [id, orgId, cleanName]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[MuscleGroups] Erro ao criar grupo muscular:', err);
    res.status(500).json({ error: 'Erro ao cadastrar grupo muscular.' });
  }
});

orgRouter.put('/muscle-groups/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Informe o nome do grupo muscular.' });
    }

    const cleanName = name.trim();
    const dup = await pool.query(
      `SELECT id FROM muscle_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2) AND id != $3`,
      [orgId, cleanName, id]
    );
    if (dup.rows.length > 0) {
      return res.status(400).json({ error: 'Já existe outro grupo muscular com este nome.' });
    }

    const result = await pool.query(
      `UPDATE muscle_groups SET name = $1
       WHERE id = $2 AND organization_id = $3
       RETURNING *`,
      [cleanName, id, orgId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Grupo muscular não encontrado.' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('[MuscleGroups] Erro ao editar grupo muscular:', err);
    res.status(500).json({ error: 'Erro ao editar grupo muscular.' });
  }
});

orgRouter.delete('/muscle-groups/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;

    const childCheck = await pool.query(
      `SELECT COUNT(*)::int AS total FROM exercises WHERE muscle_group_id = $1 AND organization_id = $2`,
      [id, orgId]
    );
    if (childCheck.rows[0].total > 0) {
      return res.status(400).json({
        error: `Não é possível excluir este grupo muscular pois existem ${childCheck.rows[0].total} exercício(s) vinculado(s) a ele.`,
      });
    }

    const del = await pool.query(
      `DELETE FROM muscle_groups WHERE id = $1 AND organization_id = $2 RETURNING id`,
      [id, orgId]
    );
    if (del.rows.length === 0) {
      return res.status(404).json({ error: 'Grupo muscular não encontrado.' });
    }

    res.json({ message: 'Grupo muscular excluído com sucesso.' });
  } catch (err) {
    console.error('[MuscleGroups] Erro ao excluir grupo muscular:', err);
    res.status(500).json({ error: 'Erro ao excluir grupo muscular.' });
  }
});

// 2.2 Cadastro de Categoria de Exercício
orgRouter.get('/exercise-categories', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const result = await pool.query(
      `SELECT ec.*,
              (SELECT COUNT(*)::int FROM exercises e WHERE e.category_id = ec.id) AS exercises_count
       FROM exercise_categories ec
       WHERE ec.organization_id = $1
       ORDER BY ec.name ASC`,
      [orgId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[ExerciseCategories] Erro ao listar categorias:', err);
    res.status(500).json({ error: 'Erro ao listar categorias de exercício.' });
  }
});

orgRouter.post('/exercise-categories', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Informe o nome da categoria.' });
    }

    const cleanName = name.trim();
    const dup = await pool.query(
      `SELECT id FROM exercise_categories WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
      [orgId, cleanName]
    );
    if (dup.rows.length > 0) {
      return res.status(400).json({ error: 'Já existe uma categoria com este nome.' });
    }

    const id = crypto.randomUUID();
    const result = await pool.query(
      `INSERT INTO exercise_categories (id, organization_id, name)
       VALUES ($1, $2, $3)
       RETURNING *, 0 AS exercises_count`,
      [id, orgId, cleanName]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[ExerciseCategories] Erro ao criar categoria:', err);
    res.status(500).json({ error: 'Erro ao cadastrar categoria de exercício.' });
  }
});

orgRouter.put('/exercise-categories/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Informe o nome da categoria.' });
    }

    const cleanName = name.trim();
    const dup = await pool.query(
      `SELECT id FROM exercise_categories WHERE organization_id = $1 AND LOWER(name) = LOWER($2) AND id != $3`,
      [orgId, cleanName, id]
    );
    if (dup.rows.length > 0) {
      return res.status(400).json({ error: 'Já existe outra categoria com este nome.' });
    }

    const result = await pool.query(
      `UPDATE exercise_categories SET name = $1
       WHERE id = $2 AND organization_id = $3
       RETURNING *`,
      [cleanName, id, orgId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Categoria não encontrada.' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('[ExerciseCategories] Erro ao editar categoria:', err);
    res.status(500).json({ error: 'Erro ao editar categoria de exercício.' });
  }
});

orgRouter.delete('/exercise-categories/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;

    const childCheck = await pool.query(
      `SELECT COUNT(*)::int AS total FROM exercises WHERE category_id = $1 AND organization_id = $2`,
      [id, orgId]
    );
    if (childCheck.rows[0].total > 0) {
      return res.status(400).json({
        error: `Não é possível excluir esta categoria pois existem ${childCheck.rows[0].total} exercício(s) vinculado(s) a ela.`,
      });
    }

    const del = await pool.query(
      `DELETE FROM exercise_categories WHERE id = $1 AND organization_id = $2 RETURNING id`,
      [id, orgId]
    );
    if (del.rows.length === 0) {
      return res.status(404).json({ error: 'Categoria não encontrada.' });
    }

    res.json({ message: 'Categoria excluída com sucesso.' });
  } catch (err) {
    console.error('[ExerciseCategories] Erro ao excluir categoria:', err);
    res.status(500).json({ error: 'Erro ao excluir categoria de exercício.' });
  }
});

// 2.3 Cadastro de Exercícios
orgRouter.get('/exercises', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const result = await pool.query(
      `SELECT e.*,
              mg.name AS muscle_group_name,
              ec.name AS category_name
       FROM exercises e
       JOIN muscle_groups mg ON e.muscle_group_id = mg.id
       JOIN exercise_categories ec ON e.category_id = ec.id
       WHERE e.organization_id = $1
       ORDER BY e.is_favorite DESC, e.name ASC`,
      [orgId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[Exercises] Erro ao listar exercícios:', err);
    res.status(500).json({ error: 'Erro ao listar exercícios.' });
  }
});

orgRouter.post('/exercises', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const {
      name,
      media_type,
      media_url,
      muscle_group_id,
      new_muscle_group_name,
      category_id,
      new_category_name,
      is_favorite,
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'O Nome do exercício é obrigatório.' });
    }

    await client.query('BEGIN');

    // Resolver grupo muscular (existente ou novo digitado)
    let resolvedMuscleGroupId = muscle_group_id || '';
    if (new_muscle_group_name && new_muscle_group_name.trim()) {
      const cleanMg = new_muscle_group_name.trim();
      const existingMg = await client.query(
        `SELECT id FROM muscle_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, cleanMg]
      );
      if (existingMg.rows.length > 0) {
        resolvedMuscleGroupId = existingMg.rows[0].id;
      } else {
        resolvedMuscleGroupId = crypto.randomUUID();
        await client.query(
          `INSERT INTO muscle_groups (id, organization_id, name) VALUES ($1, $2, $3)`,
          [resolvedMuscleGroupId, orgId, cleanMg]
        );
      }
    }

    if (!resolvedMuscleGroupId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'O Grupo Muscular é obrigatório.' });
    }

    // Resolver categoria (existente ou nova digitada)
    let resolvedCategoryId = category_id || '';
    if (new_category_name && new_category_name.trim()) {
      const cleanCat = new_category_name.trim();
      const existingCat = await client.query(
        `SELECT id FROM exercise_categories WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, cleanCat]
      );
      if (existingCat.rows.length > 0) {
        resolvedCategoryId = existingCat.rows[0].id;
      } else {
        resolvedCategoryId = crypto.randomUUID();
        await client.query(
          `INSERT INTO exercise_categories (id, organization_id, name) VALUES ($1, $2, $3)`,
          [resolvedCategoryId, orgId, cleanCat]
        );
      }
    }

    if (!resolvedCategoryId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'A Categoria do exercício é obrigatória.' });
    }

    const validMediaTypes = ['none', 'photo_gif', 'video', 'youtube'];
    const cleanMediaType = validMediaTypes.includes(media_type) ? media_type : 'none';
    let savedMediaUrl: string | null = null;

    if (cleanMediaType !== 'none' && media_url && String(media_url).trim()) {
      if (cleanMediaType === 'photo_gif' || cleanMediaType === 'video') {
        savedMediaUrl = saveBase64MediaToFile(String(media_url), orgId);
      } else {
        savedMediaUrl = String(media_url).trim();
      }
    }

    const id = crypto.randomUUID();
    await client.query(
      `INSERT INTO exercises (
        id, organization_id, name, media_type, media_url, muscle_group_id, category_id, is_favorite
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        orgId,
        name.trim(),
        cleanMediaType,
        savedMediaUrl,
        resolvedMuscleGroupId,
        resolvedCategoryId,
        Boolean(is_favorite),
      ]
    );

    const fullRes = await client.query(
      `SELECT e.*, mg.name AS muscle_group_name, ec.name AS category_name
       FROM exercises e
       JOIN muscle_groups mg ON e.muscle_group_id = mg.id
       JOIN exercise_categories ec ON e.category_id = ec.id
       WHERE e.id = $1`,
      [id]
    );

    await client.query('COMMIT');
    res.status(201).json(fullRes.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[Exercises] Erro ao criar exercício:', err);
    res.status(500).json({ error: 'Erro ao cadastrar exercício.' });
  } finally {
    client.release();
  }
});

orgRouter.put('/exercises/:id', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    const {
      name,
      media_type,
      media_url,
      muscle_group_id,
      new_muscle_group_name,
      category_id,
      new_category_name,
      is_favorite,
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'O Nome do exercício é obrigatório.' });
    }

    const existingRes = await client.query(
      `SELECT * FROM exercises WHERE id = $1 AND organization_id = $2`,
      [id, orgId]
    );
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ error: 'Exercício não encontrado.' });
    }
    const existing = existingRes.rows[0];

    await client.query('BEGIN');

    let resolvedMuscleGroupId = muscle_group_id || '';
    if (new_muscle_group_name && new_muscle_group_name.trim()) {
      const cleanMg = new_muscle_group_name.trim();
      const existingMg = await client.query(
        `SELECT id FROM muscle_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, cleanMg]
      );
      if (existingMg.rows.length > 0) {
        resolvedMuscleGroupId = existingMg.rows[0].id;
      } else {
        resolvedMuscleGroupId = crypto.randomUUID();
        await client.query(
          `INSERT INTO muscle_groups (id, organization_id, name) VALUES ($1, $2, $3)`,
          [resolvedMuscleGroupId, orgId, cleanMg]
        );
      }
    }

    if (!resolvedMuscleGroupId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'O Grupo Muscular é obrigatório.' });
    }

    let resolvedCategoryId = category_id || '';
    if (new_category_name && new_category_name.trim()) {
      const cleanCat = new_category_name.trim();
      const existingCat = await client.query(
        `SELECT id FROM exercise_categories WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, cleanCat]
      );
      if (existingCat.rows.length > 0) {
        resolvedCategoryId = existingCat.rows[0].id;
      } else {
        resolvedCategoryId = crypto.randomUUID();
        await client.query(
          `INSERT INTO exercise_categories (id, organization_id, name) VALUES ($1, $2, $3)`,
          [resolvedCategoryId, orgId, cleanCat]
        );
      }
    }

    if (!resolvedCategoryId) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'A Categoria do exercício é obrigatória.' });
    }

    const validMediaTypes = ['none', 'photo_gif', 'video', 'youtube'];
    const cleanMediaType = validMediaTypes.includes(media_type) ? media_type : 'none';
    let savedMediaUrl: string | null = null;

    if (cleanMediaType !== 'none' && media_url && String(media_url).trim()) {
      if (cleanMediaType === 'photo_gif' || cleanMediaType === 'video') {
        if (String(media_url).startsWith('data:')) {
          removeUploadedFileIfLocal(existing.media_url);
          savedMediaUrl = saveBase64MediaToFile(String(media_url), orgId);
        } else {
          savedMediaUrl = String(media_url);
        }
      } else {
        if (existing.media_url && existing.media_url.startsWith('/uploads/')) {
          removeUploadedFileIfLocal(existing.media_url);
        }
        savedMediaUrl = String(media_url).trim();
      }
    } else {
      removeUploadedFileIfLocal(existing.media_url);
      savedMediaUrl = null;
    }

    await client.query(
      `UPDATE exercises SET
        name = $1,
        media_type = $2,
        media_url = $3,
        muscle_group_id = $4,
        category_id = $5,
        is_favorite = $6,
        updated_at = NOW()
       WHERE id = $7 AND organization_id = $8`,
      [
        name.trim(),
        cleanMediaType,
        savedMediaUrl,
        resolvedMuscleGroupId,
        resolvedCategoryId,
        Boolean(is_favorite),
        id,
        orgId,
      ]
    );

    const fullRes = await client.query(
      `SELECT e.*, mg.name AS muscle_group_name, ec.name AS category_name
       FROM exercises e
       JOIN muscle_groups mg ON e.muscle_group_id = mg.id
       JOIN exercise_categories ec ON e.category_id = ec.id
       WHERE e.id = $1`,
      [id]
    );

    await client.query('COMMIT');
    res.json(fullRes.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[Exercises] Erro ao atualizar exercício:', err);
    res.status(500).json({ error: 'Erro ao atualizar exercício.' });
  } finally {
    client.release();
  }
});

// Alternar favorito rapidamente
orgRouter.patch('/exercises/:id/favorite', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    const { is_favorite } = req.body;

    const result = await pool.query(
      `UPDATE exercises SET is_favorite = $1, updated_at = NOW()
       WHERE id = $2 AND organization_id = $3
       RETURNING *`,
      [Boolean(is_favorite), id, orgId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Exercício não encontrado.' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('[Exercises] Erro ao favoritar exercício:', err);
    res.status(500).json({ error: 'Erro ao favoritar exercício.' });
  }
});

orgRouter.delete('/exercises/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;

    const existing = await pool.query(
      `SELECT media_url FROM exercises WHERE id = $1 AND organization_id = $2`,
      [id, orgId]
    );
    if (existing.rows.length > 0) {
      removeUploadedFileIfLocal(existing.rows[0].media_url);
    }

    await pool.query(`DELETE FROM exercises WHERE id = $1 AND organization_id = $2`, [id, orgId]);
    res.json({ message: 'Exercício excluído com sucesso.' });
  } catch (err) {
    console.error('[Exercises] Erro ao excluir exercício:', err);
    res.status(500).json({ error: 'Erro ao excluir exercício.' });
  }
});

// ============================================================================
// 2.4 ESQUEMAS DE EXECUÇÃO (Pré-definidos e Salvos pelo Usuário)
// ============================================================================
const VALID_SCHEME_TYPES = ['series_retas', 'piramide', 'drop_set', 'rest_pause', 'ate_a_falha'];
const VALID_REP_UNITS = ['reps', 'seconds', 'minutes'];
const VALID_REST_UNITS = ['seconds', 'minutes'];

orgRouter.get('/exercise-schemes', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const result = await pool.query(
      `SELECT * FROM exercise_schemes
       WHERE organization_id = $1
       ORDER BY is_default DESC, created_at ASC`,
      [orgId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('[ExerciseSchemes] Erro ao listar esquemas:', err);
    res.status(500).json({ error: 'Erro ao listar esquemas de execução.' });
  }
});

orgRouter.post('/exercise-schemes', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Informe um nome para identificar o esquema.' });
    }

    const cleanName = String(name).trim();
    const cleanType = VALID_SCHEME_TYPES.includes(scheme_type) ? scheme_type : 'series_retas';
    const cleanSets = Math.max(1, parseInt(String(sets || 3), 10) || 3);
    const cleanReps = String(reps || '10').trim() || '10';
    const cleanUnit = VALID_REP_UNITS.includes(rep_unit) ? rep_unit : 'reps';
    const cleanRestTime = rest_time !== undefined && rest_time !== null ? String(rest_time).trim() : '';
    const cleanRestUnit = VALID_REST_UNITS.includes(rest_unit) ? rest_unit : 'seconds';

    const existing = await pool.query(
      `SELECT id FROM exercise_schemes WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
      [orgId, cleanName]
    );

    if (existing.rows.length > 0) {
      const updated = await pool.query(
        `UPDATE exercise_schemes
         SET name = $1, scheme_type = $2, sets = $3, reps = $4, rep_unit = $5, rest_time = $6, rest_unit = $7
         WHERE id = $8 AND organization_id = $9
         RETURNING *`,
        [cleanName, cleanType, cleanSets, cleanReps, cleanUnit, cleanRestTime || null, cleanRestUnit, existing.rows[0].id, orgId]
      );
      return res.json(updated.rows[0]);
    }

    const id = crypto.randomUUID();
    const result = await pool.query(
      `INSERT INTO exercise_schemes (id, organization_id, name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE)
       RETURNING *`,
      [id, orgId, cleanName, cleanType, cleanSets, cleanReps, cleanUnit, cleanRestTime || null, cleanRestUnit]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[ExerciseSchemes] Erro ao salvar esquema:', err);
    res.status(500).json({ error: 'Erro ao salvar esquema de execução.' });
  }
});

orgRouter.delete('/exercise-schemes/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    await pool.query(`DELETE FROM exercise_schemes WHERE id = $1 AND organization_id = $2`, [id, orgId]);
    res.json({ message: 'Esquema removido com sucesso.' });
  } catch (err) {
    console.error('[ExerciseSchemes] Erro ao remover esquema:', err);
    res.status(500).json({ error: 'Erro ao remover esquema.' });
  }
});

// ============================================================================
// 2.5 TEMPLATES DE TREINO
// ============================================================================
async function fetchWorkoutTemplatesWithItems(orgId: string, templateId?: string) {
  const params: any[] = [orgId];
  let whereClause = `wt.organization_id = $1`;
  if (templateId) {
    params.push(templateId);
    whereClause += ` AND wt.id = $2`;
  }

  const templatesRes = await pool.query(
    `SELECT wt.*
     FROM workout_templates wt
     WHERE ${whereClause}
     ORDER BY wt.updated_at DESC, wt.name ASC`,
    params
  );

  if (templatesRes.rows.length === 0) return [];

  const templateIds = templatesRes.rows.map((r) => r.id);
  const itemsRes = await pool.query(
    `SELECT wti.*,
            e.name AS exercise_name,
            e.media_type,
            e.media_url,
            e.muscle_group_id,
            mg.name AS muscle_group_name,
            e.category_id,
            ec.name AS category_name,
            e.is_favorite
     FROM workout_template_items wti
     JOIN exercises e ON wti.exercise_id = e.id
     JOIN muscle_groups mg ON e.muscle_group_id = mg.id
     JOIN exercise_categories ec ON e.category_id = ec.id
     WHERE wti.template_id = ANY($1::varchar[])
     ORDER BY wti.position ASC, wti.created_at ASC`,
    [templateIds]
  );

  const itemsByTemplate = new Map<string, any[]>();
  for (const row of itemsRes.rows) {
    const list = itemsByTemplate.get(row.template_id) || [];
    list.push(row);
    itemsByTemplate.set(row.template_id, list);
  }

  return templatesRes.rows.map((tpl) => ({
    ...tpl,
    items: itemsByTemplate.get(tpl.id) || [],
  }));
}

orgRouter.get('/workout-templates', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const templates = await fetchWorkoutTemplatesWithItems(orgId);
    res.json(templates);
  } catch (err) {
    console.error('[WorkoutTemplates] Erro ao listar templates:', err);
    res.status(500).json({ error: 'Erro ao listar templates de treino.' });
  }
});

orgRouter.post('/workout-templates', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const { name, student_group_id, student_group_name, items } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'O Nome do template de treino é obrigatório.' });
    }

    await client.query('BEGIN');

    // Resolver Grupo de Alunos (padrão 'Todos' quando vazio ou 'all' / 'Todos')
    let resolvedGroupId: string | null = null;
    let resolvedGroupName = 'Todos';

    if (student_group_id && student_group_id !== 'all' && student_group_id !== 'Todos') {
      const gRes = await client.query(
        `SELECT id, name FROM student_groups WHERE id = $1 AND organization_id = $2`,
        [student_group_id, orgId]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupId = gRes.rows[0].id;
        resolvedGroupName = gRes.rows[0].name;
      }
    } else if (
      student_group_name &&
      String(student_group_name).trim() &&
      String(student_group_name).trim().toLowerCase() !== 'todos'
    ) {
      const cleanGName = String(student_group_name).trim();
      const gRes = await client.query(
        `SELECT id, name FROM student_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, cleanGName]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupId = gRes.rows[0].id;
        resolvedGroupName = gRes.rows[0].name;
      } else {
        resolvedGroupName = cleanGName;
      }
    }

    const templateId = crypto.randomUUID();
    await client.query(
      `INSERT INTO workout_templates (id, organization_id, name, student_group_id, student_group_name)
       VALUES ($1, $2, $3, $4, $5)`,
      [templateId, orgId, String(name).trim(), resolvedGroupId, resolvedGroupName]
    );

    if (Array.isArray(items) && items.length > 0) {
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        if (!it.exercise_id) continue;
        const cleanType = VALID_SCHEME_TYPES.includes(it.scheme_type) ? it.scheme_type : 'series_retas';
        const cleanSets = Math.max(1, parseInt(String(it.sets || 3), 10) || 3);
        const cleanReps = String(it.reps || '10').trim() || '10';
        const cleanUnit = VALID_REP_UNITS.includes(it.rep_unit) ? it.rep_unit : 'reps';
        const cleanRestTime = it.rest_time !== undefined && it.rest_time !== null ? String(it.rest_time).trim() : '';
        const cleanRestUnit = VALID_REST_UNITS.includes(it.rest_unit) ? it.rest_unit : 'seconds';
        const cleanWeight = it.weight !== undefined && it.weight !== null ? String(it.weight).trim() : '';
        const cleanSchemeName = String(it.scheme_name || `${cleanSets}x${cleanReps}`).trim();

        await client.query(
          `INSERT INTO workout_template_items (
            id, template_id, organization_id, position, exercise_id,
            scheme_id, scheme_name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit, weight, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            crypto.randomUUID(),
            templateId,
            orgId,
            idx,
            it.exercise_id,
            it.scheme_id || null,
            cleanSchemeName,
            cleanType,
            cleanSets,
            cleanReps,
            cleanUnit,
            cleanRestTime || null,
            cleanRestUnit,
            cleanWeight || null,
            it.notes || null,
          ]
        );
      }
    }

    await client.query('COMMIT');
    const created = await fetchWorkoutTemplatesWithItems(orgId, templateId);
    res.status(201).json(created[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[WorkoutTemplates] Erro ao criar template:', err);
    res.status(500).json({ error: 'Erro ao criar template de treino.' });
  } finally {
    client.release();
  }
});

orgRouter.put('/workout-templates/:id', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    const { name, student_group_id, student_group_name, items } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'O Nome do template de treino é obrigatório.' });
    }

    const check = await client.query(
      `SELECT id FROM workout_templates WHERE id = $1 AND organization_id = $2`,
      [id, orgId]
    );
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Template de treino não encontrado.' });
    }

    await client.query('BEGIN');

    let resolvedGroupId: string | null = null;
    let resolvedGroupName = 'Todos';

    if (student_group_id && student_group_id !== 'all' && student_group_id !== 'Todos') {
      const gRes = await client.query(
        `SELECT id, name FROM student_groups WHERE id = $1 AND organization_id = $2`,
        [student_group_id, orgId]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupId = gRes.rows[0].id;
        resolvedGroupName = gRes.rows[0].name;
      }
    } else if (
      student_group_name &&
      String(student_group_name).trim() &&
      String(student_group_name).trim().toLowerCase() !== 'todos'
    ) {
      const cleanGName = String(student_group_name).trim();
      const gRes = await client.query(
        `SELECT id, name FROM student_groups WHERE organization_id = $1 AND LOWER(name) = LOWER($2)`,
        [orgId, cleanGName]
      );
      if (gRes.rows.length > 0) {
        resolvedGroupId = gRes.rows[0].id;
        resolvedGroupName = gRes.rows[0].name;
      } else {
        resolvedGroupName = cleanGName;
      }
    }

    await client.query(
      `UPDATE workout_templates
       SET name = $1, student_group_id = $2, student_group_name = $3, updated_at = NOW()
       WHERE id = $4 AND organization_id = $5`,
      [String(name).trim(), resolvedGroupId, resolvedGroupName, id, orgId]
    );

    await client.query(
      `DELETE FROM workout_template_items WHERE template_id = $1 AND organization_id = $2`,
      [id, orgId]
    );

    if (Array.isArray(items) && items.length > 0) {
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        if (!it.exercise_id) continue;
        const cleanType = VALID_SCHEME_TYPES.includes(it.scheme_type) ? it.scheme_type : 'series_retas';
        const cleanSets = Math.max(1, parseInt(String(it.sets || 3), 10) || 3);
        const cleanReps = String(it.reps || '10').trim() || '10';
        const cleanUnit = VALID_REP_UNITS.includes(it.rep_unit) ? it.rep_unit : 'reps';
        const cleanRestTime = it.rest_time !== undefined && it.rest_time !== null ? String(it.rest_time).trim() : '';
        const cleanRestUnit = VALID_REST_UNITS.includes(it.rest_unit) ? it.rest_unit : 'seconds';
        const cleanWeight = it.weight !== undefined && it.weight !== null ? String(it.weight).trim() : '';
        const cleanSchemeName = String(it.scheme_name || `${cleanSets}x${cleanReps}`).trim();

        await client.query(
          `INSERT INTO workout_template_items (
            id, template_id, organization_id, position, exercise_id,
            scheme_id, scheme_name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit, weight, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            crypto.randomUUID(),
            id,
            orgId,
            idx,
            it.exercise_id,
            it.scheme_id || null,
            cleanSchemeName,
            cleanType,
            cleanSets,
            cleanReps,
            cleanUnit,
            cleanRestTime || null,
            cleanRestUnit,
            cleanWeight || null,
            it.notes || null,
          ]
        );
      }
    }

    await client.query('COMMIT');
    const updated = await fetchWorkoutTemplatesWithItems(orgId, String(id));
    res.json(updated[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[WorkoutTemplates] Erro ao atualizar template:', err);
    res.status(500).json({ error: 'Erro ao atualizar template de treino.' });
  } finally {
    client.release();
  }
});

orgRouter.delete('/workout-templates/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id } = req.params;
    await pool.query(`DELETE FROM workout_templates WHERE id = $1 AND organization_id = $2`, [id, orgId]);
    res.json({ message: 'Template de treino excluído com sucesso.' });
  } catch (err) {
    console.error('[WorkoutTemplates] Erro ao excluir template:', err);
    res.status(500).json({ error: 'Erro ao excluir template de treino.' });
  }
});

// ============================================================================
// 1.2 PROGRAMAÇÃO DE TREINOS DO ALUNO (Vinculados à Ficha do Aluno)
// ============================================================================
async function fetchStudentWorkoutsWithItems(
  orgId: string,
  studentId: string,
  workoutId?: string
) {
  const params: any[] = [orgId, studentId];
  let whereClause = `sw.organization_id = $1 AND sw.student_id = $2`;
  if (workoutId) {
    params.push(workoutId);
    whereClause += ` AND sw.id = $3`;
  }

  const workoutsRes = await pool.query(
    `SELECT sw.*
     FROM student_workouts sw
     WHERE ${whereClause}
     ORDER BY sw.created_at ASC, sw.name ASC`,
    params
  );

  if (workoutsRes.rows.length === 0) return [];

  const workoutIds = workoutsRes.rows.map((r) => r.id);
  const itemsRes = await pool.query(
    `SELECT swi.*,
            e.name AS exercise_name,
            e.media_type,
            e.media_url,
            e.muscle_group_id,
            mg.name AS muscle_group_name,
            e.category_id,
            ec.name AS category_name,
            e.is_favorite
     FROM student_workout_items swi
     JOIN exercises e ON swi.exercise_id = e.id
     JOIN muscle_groups mg ON e.muscle_group_id = mg.id
     JOIN exercise_categories ec ON e.category_id = ec.id
     WHERE swi.workout_id = ANY($1::varchar[])
     ORDER BY swi.position ASC, swi.created_at ASC`,
    [workoutIds]
  );

  const itemsByWorkout = new Map<string, any[]>();
  for (const row of itemsRes.rows) {
    const list = itemsByWorkout.get(row.workout_id) || [];
    list.push(row);
    itemsByWorkout.set(row.workout_id, list);
  }

  return workoutsRes.rows.map((wk) => ({
    ...wk,
    items: itemsByWorkout.get(wk.id) || [],
  }));
}

orgRouter.get('/students/:studentId/workouts', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const workouts = await fetchStudentWorkoutsWithItems(orgId, studentId);
    res.json(workouts);
  } catch (err) {
    console.error('[StudentWorkouts] Erro ao listar treinos do aluno:', err);
    res.status(500).json({ error: 'Erro ao listar treinos do aluno.' });
  }
});

orgRouter.post('/students/:studentId/workouts', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const { name, notes, items } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'O Nome do treino é obrigatório.' });
    }

    const stCheck = await client.query(
      `SELECT id FROM students WHERE id = $1 AND organization_id = $2`,
      [studentId, orgId]
    );
    if (stCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Aluno não encontrado.' });
    }

    await client.query('BEGIN');

    const workoutId = crypto.randomUUID();
    await client.query(
      `INSERT INTO student_workouts (id, organization_id, student_id, name, notes)
       VALUES ($1, $2, $3, $4, $5)`,
      [workoutId, orgId, studentId, String(name).trim(), notes ? String(notes).trim() : null]
    );

    if (Array.isArray(items) && items.length > 0) {
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        if (!it.exercise_id) continue;
        const cleanType = VALID_SCHEME_TYPES.includes(it.scheme_type) ? it.scheme_type : 'series_retas';
        const cleanSets = Math.max(1, parseInt(String(it.sets || 3), 10) || 3);
        const cleanReps = String(it.reps || '10').trim() || '10';
        const cleanUnit = VALID_REP_UNITS.includes(it.rep_unit) ? it.rep_unit : 'reps';
        const cleanRestTime =
          it.rest_time !== undefined && it.rest_time !== null ? String(it.rest_time).trim() : '';
        const cleanRestUnit = VALID_REST_UNITS.includes(it.rest_unit) ? it.rest_unit : 'seconds';
        const cleanWeight =
          it.weight !== undefined && it.weight !== null ? String(it.weight).trim() : '';
        const cleanSchemeName = String(it.scheme_name || `${cleanSets}x${cleanReps}`).trim();

        await client.query(
          `INSERT INTO student_workout_items (
            id, workout_id, organization_id, position, exercise_id,
            scheme_id, scheme_name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit, weight, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            crypto.randomUUID(),
            workoutId,
            orgId,
            idx,
            it.exercise_id,
            it.scheme_id || null,
            cleanSchemeName,
            cleanType,
            cleanSets,
            cleanReps,
            cleanUnit,
            cleanRestTime || null,
            cleanRestUnit,
            cleanWeight || null,
            it.notes || null,
          ]
        );
      }
    }

    await client.query('COMMIT');
    const created = await fetchStudentWorkoutsWithItems(orgId, studentId, workoutId);
    res.status(201).json(created[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[StudentWorkouts] Erro ao criar treino do aluno:', err);
    res.status(500).json({ error: 'Erro ao cadastrar treino do aluno.' });
  } finally {
    client.release();
  }
});

orgRouter.put('/students/:studentId/workouts/:workoutId', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const workoutId = String(req.params.workoutId);
    const { name, notes, items } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'O Nome do treino é obrigatório.' });
    }

    const check = await client.query(
      `SELECT id FROM student_workouts WHERE id = $1 AND student_id = $2 AND organization_id = $3`,
      [workoutId, studentId, orgId]
    );
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Treino do aluno não encontrado.' });
    }

    await client.query('BEGIN');

    await client.query(
      `UPDATE student_workouts
       SET name = $1, notes = $2, updated_at = NOW()
       WHERE id = $3 AND student_id = $4 AND organization_id = $5`,
      [String(name).trim(), notes ? String(notes).trim() : null, workoutId, studentId, orgId]
    );

    await client.query(
      `DELETE FROM student_workout_items WHERE workout_id = $1 AND organization_id = $2`,
      [workoutId, orgId]
    );

    if (Array.isArray(items) && items.length > 0) {
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        if (!it.exercise_id) continue;
        const cleanType = VALID_SCHEME_TYPES.includes(it.scheme_type) ? it.scheme_type : 'series_retas';
        const cleanSets = Math.max(1, parseInt(String(it.sets || 3), 10) || 3);
        const cleanReps = String(it.reps || '10').trim() || '10';
        const cleanUnit = VALID_REP_UNITS.includes(it.rep_unit) ? it.rep_unit : 'reps';
        const cleanRestTime =
          it.rest_time !== undefined && it.rest_time !== null ? String(it.rest_time).trim() : '';
        const cleanRestUnit = VALID_REST_UNITS.includes(it.rest_unit) ? it.rest_unit : 'seconds';
        const cleanWeight =
          it.weight !== undefined && it.weight !== null ? String(it.weight).trim() : '';
        const cleanSchemeName = String(it.scheme_name || `${cleanSets}x${cleanReps}`).trim();

        await client.query(
          `INSERT INTO student_workout_items (
            id, workout_id, organization_id, position, exercise_id,
            scheme_id, scheme_name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit, weight, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            crypto.randomUUID(),
            workoutId,
            orgId,
            idx,
            it.exercise_id,
            it.scheme_id || null,
            cleanSchemeName,
            cleanType,
            cleanSets,
            cleanReps,
            cleanUnit,
            cleanRestTime || null,
            cleanRestUnit,
            cleanWeight || null,
            it.notes || null,
          ]
        );
      }
    }

    await client.query('COMMIT');
    const updated = await fetchStudentWorkoutsWithItems(orgId, studentId, workoutId);
    res.json(updated[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[StudentWorkouts] Erro ao atualizar treino do aluno:', err);
    res.status(500).json({ error: 'Erro ao atualizar treino do aluno.' });
  } finally {
    client.release();
  }
});

orgRouter.delete('/students/:studentId/workouts/:workoutId', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const workoutId = String(req.params.workoutId);
    await pool.query(
      `DELETE FROM student_workouts WHERE id = $1 AND student_id = $2 AND organization_id = $3`,
      [workoutId, studentId, orgId]
    );
    res.json({ message: 'Treino do aluno excluído com sucesso.' });
  } catch (err) {
    console.error('[StudentWorkouts] Erro ao excluir treino do aluno:', err);
    res.status(500).json({ error: 'Erro ao excluir treino do aluno.' });
  }
});

/* ==========================================================================
   AGENDA DE TREINOS DO ALUNO (Scheduled Workouts: fixed_days & sequence)
   ========================================================================== */

async function fetchPersonalWeeklySchedule(orgId: string) {
  const workoutsRes = await pool.query(
    `SELECT 
       ssw.*,
       s.name AS student_name,
       s.phone AS student_phone,
       s.email AS student_email,
       s.gender AS student_gender,
       s.group_name AS student_group_name,
       s.schedule_type AS student_schedule_type
     FROM student_scheduled_workouts ssw
     JOIN students s ON ssw.student_id = s.id AND ssw.organization_id = s.organization_id
     WHERE ssw.organization_id = $1
       AND s.schedule_type = 'fixed_days'
       AND ssw.schedule_type = 'fixed_days'
     ORDER BY ssw.day_of_week ASC, ssw.scheduled_time ASC NULLS LAST, s.name ASC, ssw.name ASC, ssw.created_at ASC`,
    [orgId]
  );

  if (workoutsRes.rows.length === 0) return [];

  const workoutIds = workoutsRes.rows.map((r) => r.id);
  const itemsRes = await pool.query(
    `SELECT sswi.*,
            e.name AS exercise_name,
            e.media_type,
            e.media_url,
            e.muscle_group_id,
            mg.name AS muscle_group_name,
            e.category_id,
            ec.name AS category_name,
            e.is_favorite
     FROM student_scheduled_workout_items sswi
     JOIN exercises e ON sswi.exercise_id = e.id
     JOIN muscle_groups mg ON e.muscle_group_id = mg.id
     JOIN exercise_categories ec ON e.category_id = ec.id
     WHERE sswi.scheduled_workout_id = ANY($1::varchar[])
     ORDER BY sswi.position ASC, sswi.created_at ASC`,
    [workoutIds]
  );

  const itemsByWorkout = new Map<string, any[]>();
  for (const row of itemsRes.rows) {
    const list = itemsByWorkout.get(row.scheduled_workout_id) || [];
    list.push(row);
    itemsByWorkout.set(row.scheduled_workout_id, list);
  }

  return workoutsRes.rows.map((wk) => ({
    ...wk,
    items: itemsByWorkout.get(wk.id) || [],
  }));
}

orgRouter.get('/personal-schedule', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const workouts = await fetchPersonalWeeklySchedule(orgId);
    res.json(workouts);
  } catch (err) {
    console.error('[PersonalSchedule] Erro ao listar agenda do personal:', err);
    res.status(500).json({ error: 'Erro ao carregar agenda do personal.' });
  }
});

orgRouter.get('/scheduled-workout-overrides', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { startDate, endDate, studentId } = req.query as {
      startDate?: string;
      endDate?: string;
      studentId?: string;
    };

    const conditions: string[] = ['swo.organization_id = $1'];
    const params: any[] = [orgId];

    if (startDate && endDate) {
      params.push(startDate, endDate);
      const startIdx = params.length - 1;
      const endIdx = params.length;
      conditions.push(`(
        (swo.original_date >= $${startIdx} AND swo.original_date <= $${endIdx})
        OR (swo.rescheduled_date IS NOT NULL AND swo.rescheduled_date >= $${startIdx} AND swo.rescheduled_date <= $${endIdx})
      )`);
    }

    if (studentId) {
      params.push(studentId);
      conditions.push(`swo.student_id = $${params.length}`);
    }

    const query = `
      SELECT swo.*,
             s.name AS student_name,
             ssw.name AS scheduled_workout_name
      FROM scheduled_workout_overrides swo
      JOIN students s ON swo.student_id = s.id AND swo.organization_id = s.organization_id
      JOIN student_scheduled_workouts ssw ON swo.scheduled_workout_id = ssw.id AND swo.organization_id = ssw.organization_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY swo.original_date ASC, swo.created_at ASC
    `;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('[ScheduledOverrides] Erro ao buscar exceções da agenda:', err);
    res.status(500).json({ error: 'Erro ao carregar exceções da agenda.' });
  }
});

orgRouter.post('/scheduled-workout-overrides', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const {
      scheduled_workout_id,
      student_id,
      original_date,
      status,
      rescheduled_date,
      rescheduled_time,
      notes,
    } = req.body;

    if (!scheduled_workout_id || !student_id || !original_date || !status) {
      return res.status(400).json({
        error: 'scheduled_workout_id, student_id, original_date e status são obrigatórios.',
      });
    }

    if (!['cancelled', 'rescheduled', 'completed'].includes(status)) {
      return res.status(400).json({ error: 'Status inválido. Use "cancelled", "rescheduled" ou "completed".' });
    }

    if (status === 'rescheduled' && !rescheduled_date) {
      return res.status(400).json({ error: 'Data de reagendamento é obrigatória quando o status for "rescheduled".' });
    }

    const id = crypto.randomUUID();
    const result = await pool.query(
      `INSERT INTO scheduled_workout_overrides (
         id, organization_id, scheduled_workout_id, student_id, original_date,
         status, rescheduled_date, rescheduled_time, notes, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (scheduled_workout_id, original_date)
       DO UPDATE SET
         status = EXCLUDED.status,
         rescheduled_date = EXCLUDED.rescheduled_date,
         rescheduled_time = EXCLUDED.rescheduled_time,
         notes = EXCLUDED.notes,
         updated_at = NOW()
       RETURNING *`,
      [
        id,
        orgId,
        scheduled_workout_id,
        student_id,
        original_date,
        status,
        rescheduled_date || null,
        rescheduled_time || null,
        notes ? String(notes).trim() : null,
      ]
    );

    res.json(result.rows[0]);
  } catch (err) {
    console.error('[ScheduledOverrides] Erro ao salvar exceção da agenda:', err);
    res.status(500).json({ error: 'Erro ao salvar alteração da agenda.' });
  }
});

orgRouter.delete('/scheduled-workout-overrides', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { id, scheduled_workout_id, original_date } = (req.query.id ? req.query : req.body) as {
      id?: string;
      scheduled_workout_id?: string;
      original_date?: string;
    };

    if (id) {
      await pool.query(
        `DELETE FROM scheduled_workout_overrides WHERE id = $1 AND organization_id = $2`,
        [id, orgId]
      );
    } else if (scheduled_workout_id && original_date) {
      await pool.query(
        `DELETE FROM scheduled_workout_overrides 
         WHERE scheduled_workout_id = $1 AND original_date = $2 AND organization_id = $3`,
        [scheduled_workout_id, original_date, orgId]
      );
    } else {
      return res.status(400).json({
        error: 'Informe id ou (scheduled_workout_id e original_date) para restaurar o agendamento.',
      });
    }

    res.json({ success: true, message: 'Agendamento restaurado para o padrão original.' });
  } catch (err) {
    console.error('[ScheduledOverrides] Erro ao deletar exceção da agenda:', err);
    res.status(500).json({ error: 'Erro ao restaurar agendamento original.' });
  }
});

async function fetchStudentScheduledWorkoutsWithItems(
  orgId: string,
  studentId: string,
  scheduledWorkoutId?: string
) {
  const params: any[] = [orgId, studentId];
  let whereClause = `ssw.organization_id = $1 AND ssw.student_id = $2`;

  if (scheduledWorkoutId) {
    params.push(scheduledWorkoutId);
    whereClause += ` AND ssw.id = $3`;
  }

  const workoutsRes = await pool.query(
    `SELECT ssw.*
     FROM student_scheduled_workouts ssw
     WHERE ${whereClause}
     ORDER BY ssw.schedule_type ASC, ssw.day_of_week ASC NULLS LAST, ssw.scheduled_time ASC NULLS LAST, ssw.sequence_order ASC NULLS LAST, ssw.created_at ASC`,
    params
  );

  if (workoutsRes.rows.length === 0) return [];

  const workoutIds = workoutsRes.rows.map((r) => r.id);
  const itemsRes = await pool.query(
    `SELECT sswi.*,
            e.name AS exercise_name,
            e.media_type,
            e.media_url,
            e.muscle_group_id,
            mg.name AS muscle_group_name,
            e.category_id,
            ec.name AS category_name,
            e.is_favorite
     FROM student_scheduled_workout_items sswi
     JOIN exercises e ON sswi.exercise_id = e.id
     JOIN muscle_groups mg ON e.muscle_group_id = mg.id
     JOIN exercise_categories ec ON e.category_id = ec.id
     WHERE sswi.scheduled_workout_id = ANY($1::varchar[])
     ORDER BY sswi.position ASC, sswi.created_at ASC`,
    [workoutIds]
  );

  const itemsByWorkout = new Map<string, any[]>();
  for (const row of itemsRes.rows) {
    const list = itemsByWorkout.get(row.scheduled_workout_id) || [];
    list.push(row);
    itemsByWorkout.set(row.scheduled_workout_id, list);
  }

  return workoutsRes.rows.map((wk) => ({
    ...wk,
    items: itemsByWorkout.get(wk.id) || [],
  }));
}

orgRouter.get('/students/:studentId/scheduled-workouts', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const workouts = await fetchStudentScheduledWorkoutsWithItems(orgId, studentId);
    res.json(workouts);
  } catch (err) {
    console.error('[StudentScheduledWorkouts] Erro ao listar treinos agendados do aluno:', err);
    res.status(500).json({ error: 'Erro ao listar treinos agendados do aluno.' });
  }
});

orgRouter.post('/students/:studentId/scheduled-workouts', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const {
      name,
      notes,
      schedule_type,
      days_of_week,
      day_of_week,
      scheduled_time,
      sequence_order,
      start_date,
      end_date,
      items,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'O Nome do treino é obrigatório.' });
    }

    const cleanScheduleType = schedule_type === 'sequence' ? 'sequence' : 'fixed_days';
    const cleanStartDate = start_date && String(start_date).trim() ? String(start_date).trim() : null;
    const cleanEndDate = end_date && String(end_date).trim() ? String(end_date).trim() : null;
    const cleanScheduledTime =
      cleanScheduleType === 'fixed_days' && scheduled_time && String(scheduled_time).trim()
        ? String(scheduled_time).trim().slice(0, 5)
        : null;

    await client.query('BEGIN');

    // Suporte para múltiplos dias se for 'fixed_days' e days_of_week for array não-vazio
    const targetDays: (number | null)[] = [];
    if (cleanScheduleType === 'fixed_days') {
      if (Array.isArray(days_of_week) && days_of_week.length > 0) {
        for (const d of days_of_week) {
          const num = parseInt(String(d), 10);
          if (!isNaN(num) && num >= 0 && num <= 6) {
            targetDays.push(num);
          }
        }
      } else if (day_of_week !== undefined && day_of_week !== null && day_of_week !== '') {
        const num = parseInt(String(day_of_week), 10);
        if (!isNaN(num) && num >= 0 && num <= 6) {
          targetDays.push(num);
        }
      }
      if (targetDays.length === 0) {
        // Padrão: Segunda-feira (1) caso não fornecido
        targetDays.push(1);
      }
    } else {
      targetDays.push(null);
    }

    // Se for sequence, calcular o próximo sequence_order caso não fornecido
    let targetSeq = parseInt(String(sequence_order), 10);
    if (isNaN(targetSeq) || targetSeq < 1) {
      const maxSeqRes = await client.query(
        `SELECT COALESCE(MAX(sequence_order), 0) + 1 AS next_seq
         FROM student_scheduled_workouts
         WHERE organization_id = $1 AND student_id = $2 AND schedule_type = 'sequence'`,
        [orgId, studentId]
      );
      targetSeq = parseInt(maxSeqRes.rows[0].next_seq, 10) || 1;
    }

    const createdIds: string[] = [];

    for (let dayIdx = 0; dayIdx < targetDays.length; dayIdx++) {
      const currentDay = targetDays[dayIdx];
      const scheduledWorkoutId = crypto.randomUUID();
      createdIds.push(scheduledWorkoutId);

      await client.query(
        `INSERT INTO student_scheduled_workouts (
          id, organization_id, student_id, name, notes, schedule_type, day_of_week, sequence_order, start_date, end_date, scheduled_time
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          scheduledWorkoutId,
          orgId,
          studentId,
          String(name).trim(),
          notes ? String(notes).trim() : null,
          cleanScheduleType,
          currentDay,
          cleanScheduleType === 'sequence' ? targetSeq : null,
          cleanStartDate,
          cleanEndDate,
          cleanScheduledTime,
        ]
      );

      if (Array.isArray(items) && items.length > 0) {
        for (let idx = 0; idx < items.length; idx++) {
          const it = items[idx];
          if (!it.exercise_id) continue;
          const cleanType = VALID_SCHEME_TYPES.includes(it.scheme_type) ? it.scheme_type : 'series_retas';
          const cleanSets = Math.max(1, parseInt(String(it.sets || 3), 10) || 3);
          const cleanReps = String(it.reps || '10').trim() || '10';
          const cleanUnit = VALID_REP_UNITS.includes(it.rep_unit) ? it.rep_unit : 'reps';
          const cleanRestTime =
            it.rest_time !== undefined && it.rest_time !== null ? String(it.rest_time).trim() : '';
          const cleanRestUnit = VALID_REST_UNITS.includes(it.rest_unit) ? it.rest_unit : 'seconds';
          const cleanWeight =
            it.weight !== undefined && it.weight !== null ? String(it.weight).trim() : '';
          const cleanSchemeName = String(it.scheme_name || `${cleanSets}x${cleanReps}`).trim();

          await client.query(
            `INSERT INTO student_scheduled_workout_items (
              id, scheduled_workout_id, organization_id, position, exercise_id,
              scheme_id, scheme_name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit, weight, notes
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [
              crypto.randomUUID(),
              scheduledWorkoutId,
              orgId,
              idx,
              it.exercise_id,
              it.scheme_id || null,
              cleanSchemeName,
              cleanType,
              cleanSets,
              cleanReps,
              cleanUnit,
              cleanRestTime || null,
              cleanRestUnit,
              cleanWeight || null,
              it.notes || null,
            ]
          );
        }
      }
    }

    await client.query('COMMIT');
    const createdList = await fetchStudentScheduledWorkoutsWithItems(orgId, studentId, createdIds[0]);
    res.status(201).json(createdList[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[StudentScheduledWorkouts] Erro ao criar treino agendado do aluno:', err);
    res.status(500).json({ error: 'Erro ao agendar treino do aluno.' });
  } finally {
    client.release();
  }
});

orgRouter.put('/students/:studentId/scheduled-workouts/:id', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const scheduledWorkoutId = String(req.params.id);
    const {
      name,
      notes,
      schedule_type,
      day_of_week,
      scheduled_time,
      sequence_order,
      start_date,
      end_date,
      items,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'O Nome do treino é obrigatório.' });
    }

    const check = await client.query(
      `SELECT id FROM student_scheduled_workouts WHERE id = $1 AND student_id = $2 AND organization_id = $3`,
      [scheduledWorkoutId, studentId, orgId]
    );
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Treino agendado não encontrado.' });
    }

    const cleanScheduleType = schedule_type === 'sequence' ? 'sequence' : 'fixed_days';
    const cleanDay =
      cleanScheduleType === 'fixed_days' && day_of_week !== undefined && day_of_week !== null
        ? Math.min(6, Math.max(0, parseInt(String(day_of_week), 10)))
        : null;
    const cleanScheduledTime =
      cleanScheduleType === 'fixed_days' && scheduled_time && String(scheduled_time).trim()
        ? String(scheduled_time).trim().slice(0, 5)
        : null;
    const cleanSeq =
      cleanScheduleType === 'sequence' && sequence_order !== undefined && sequence_order !== null
        ? Math.max(1, parseInt(String(sequence_order), 10))
        : null;
    const cleanStartDate = start_date && String(start_date).trim() ? String(start_date).trim() : null;
    const cleanEndDate = end_date && String(end_date).trim() ? String(end_date).trim() : null;

    await client.query('BEGIN');

    await client.query(
      `UPDATE student_scheduled_workouts
       SET name = $1, notes = $2, schedule_type = $3, day_of_week = $4, sequence_order = $5,
           start_date = $6, end_date = $7, scheduled_time = $8, updated_at = NOW()
       WHERE id = $9 AND student_id = $10 AND organization_id = $11`,
      [
        String(name).trim(),
        notes ? String(notes).trim() : null,
        cleanScheduleType,
        cleanDay,
        cleanSeq,
        cleanStartDate,
        cleanEndDate,
        cleanScheduledTime,
        scheduledWorkoutId,
        studentId,
        orgId,
      ]
    );

    await client.query(
      `DELETE FROM student_scheduled_workout_items WHERE scheduled_workout_id = $1 AND organization_id = $2`,
      [scheduledWorkoutId, orgId]
    );

    if (Array.isArray(items) && items.length > 0) {
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        if (!it.exercise_id) continue;
        const cleanType = VALID_SCHEME_TYPES.includes(it.scheme_type) ? it.scheme_type : 'series_retas';
        const cleanSets = Math.max(1, parseInt(String(it.sets || 3), 10) || 3);
        const cleanReps = String(it.reps || '10').trim() || '10';
        const cleanUnit = VALID_REP_UNITS.includes(it.rep_unit) ? it.rep_unit : 'reps';
        const cleanRestTime =
          it.rest_time !== undefined && it.rest_time !== null ? String(it.rest_time).trim() : '';
        const cleanRestUnit = VALID_REST_UNITS.includes(it.rest_unit) ? it.rest_unit : 'seconds';
        const cleanWeight =
          it.weight !== undefined && it.weight !== null ? String(it.weight).trim() : '';
        const cleanSchemeName = String(it.scheme_name || `${cleanSets}x${cleanReps}`).trim();

        await client.query(
          `INSERT INTO student_scheduled_workout_items (
            id, scheduled_workout_id, organization_id, position, exercise_id,
            scheme_id, scheme_name, scheme_type, sets, reps, rep_unit, rest_time, rest_unit, weight, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            crypto.randomUUID(),
            scheduledWorkoutId,
            orgId,
            idx,
            it.exercise_id,
            it.scheme_id || null,
            cleanSchemeName,
            cleanType,
            cleanSets,
            cleanReps,
            cleanUnit,
            cleanRestTime || null,
            cleanRestUnit,
            cleanWeight || null,
            it.notes || null,
          ]
        );
      }
    }

    await client.query('COMMIT');
    const updated = await fetchStudentScheduledWorkoutsWithItems(orgId, studentId, scheduledWorkoutId);
    res.json(updated[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[StudentScheduledWorkouts] Erro ao atualizar treino agendado do aluno:', err);
    res.status(500).json({ error: 'Erro ao atualizar treino agendado do aluno.' });
  } finally {
    client.release();
  }
});

orgRouter.delete('/students/:studentId/scheduled-workouts/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const scheduledWorkoutId = String(req.params.id);
    await pool.query(
      `DELETE FROM student_scheduled_workouts WHERE id = $1 AND student_id = $2 AND organization_id = $3`,
      [scheduledWorkoutId, studentId, orgId]
    );
    res.json({ message: 'Treino agendado excluído com sucesso.' });
  } catch (err) {
    console.error('[StudentScheduledWorkouts] Erro ao excluir treino agendado do aluno:', err);
    res.status(500).json({ error: 'Erro ao excluir treino agendado do aluno.' });
  }
});

/* ---------------- Atendimento / Sessões de Treino do Aluno ---------------- */

orgRouter.get('/attendance-sessions', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const { studentId, startDate, endDate, date } = req.query as {
      studentId?: string;
      startDate?: string;
      endDate?: string;
      date?: string;
    };

    const conditions: string[] = ['sas.organization_id = $1'];
    const params: any[] = [orgId];

    if (studentId) {
      params.push(studentId);
      conditions.push(`sas.student_id = $${params.length}`);
    }

    if (date) {
      params.push(date);
      conditions.push(`sas.session_date = $${params.length}`);
    }

    if (startDate && endDate) {
      params.push(startDate, endDate);
      conditions.push(`sas.session_date >= $${params.length - 1} AND sas.session_date <= $${params.length}`);
    }

    const query = `
      SELECT sas.*,
             s.name AS student_name,
             s.phone AS student_phone,
             s.gender AS student_gender,
             sg.name AS student_group_name
      FROM student_attendance_sessions sas
      JOIN students s ON sas.student_id = s.id AND sas.organization_id = s.organization_id
      LEFT JOIN student_groups sg ON s.group_id = sg.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY sas.started_at DESC, sas.created_at DESC
    `;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('[AttendanceSessions] Erro ao listar sessões:', err);
    res.status(500).json({ error: 'Erro ao listar sessões de atendimento.' });
  }
});

orgRouter.get('/attendance-sessions/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const sessionId = String(req.params.id);

    const sessionRes = await pool.query(
      `SELECT sas.*,
              s.name AS student_name,
              s.phone AS student_phone,
              s.gender AS student_gender,
              sg.name AS student_group_name
       FROM student_attendance_sessions sas
       JOIN students s ON sas.student_id = s.id AND sas.organization_id = s.organization_id
       LEFT JOIN student_groups sg ON s.group_id = sg.id
       WHERE sas.id = $1 AND sas.organization_id = $2`,
      [sessionId, orgId]
    );

    if (sessionRes.rows.length === 0) {
      return res.status(404).json({ error: 'Sessão de atendimento não encontrada.' });
    }

    const session = sessionRes.rows[0];

    const itemsRes = await pool.query(
      `SELECT * FROM student_attendance_session_items
       WHERE session_id = $1 AND organization_id = $2
       ORDER BY position ASC, created_at ASC`,
      [sessionId, orgId]
    );

    session.items = itemsRes.rows;
    res.json(session);
  } catch (err) {
    console.error('[AttendanceSessions] Erro ao buscar detalhes da sessão:', err);
    res.status(500).json({ error: 'Erro ao buscar detalhes da sessão de atendimento.' });
  }
});

orgRouter.post('/attendance-sessions', async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    const orgId = req.activeOrgId!;
    const {
      student_id,
      scheduled_workout_id,
      workout_name,
      session_date,
      started_at,
      completed_at,
      duration_seconds,
      perceived_effort,
      general_notes,
      items,
    } = req.body;

    if (!student_id || !workout_name || !session_date) {
      return res.status(400).json({
        error: 'student_id, workout_name e session_date são obrigatórios.',
      });
    }

    await client.query('BEGIN');

    const sessionId = crypto.randomUUID();
    const itemList = Array.isArray(items) ? items : [];

    let completedCount = 0;
    let skippedCount = 0;

    for (const it of itemList) {
      if (it.status === 'completed') completedCount++;
      else if (it.status === 'not_done') skippedCount++;
    }

    const sessionInsertQuery = `
      INSERT INTO student_attendance_sessions (
        id, organization_id, student_id, scheduled_workout_id, workout_name,
        session_date, started_at, completed_at, duration_seconds,
        perceived_effort, general_notes, total_exercises, completed_exercises, skipped_exercises
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      RETURNING *
    `;

    const sessionResult = await client.query(sessionInsertQuery, [
      sessionId,
      orgId,
      student_id,
      scheduled_workout_id || null,
      String(workout_name).trim(),
      String(session_date).trim(),
      started_at ? new Date(started_at) : new Date(),
      completed_at ? new Date(completed_at) : new Date(),
      Number(duration_seconds) || 0,
      perceived_effort ? Number(perceived_effort) : null,
      general_notes ? String(general_notes).trim() : null,
      itemList.length,
      completedCount,
      skippedCount,
    ]);

    const insertedSession = sessionResult.rows[0];

    // Inserir cada item da sessão
    for (let i = 0; i < itemList.length; i++) {
      const it = itemList[i];
      const itemId = crypto.randomUUID();
      const performedSetsJson = JSON.stringify(it.performed_sets || []);
      const issuesJson = JSON.stringify(it.issues || []);

      await client.query(
        `INSERT INTO student_attendance_session_items (
           id, session_id, organization_id, position, exercise_id, exercise_name,
           muscle_group_name, category_name, scheme_name, scheme_type, status,
           reason_not_done, target_sets, target_reps, target_weight, target_rest_time,
           performed_sets, issues, notes
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb, $18::jsonb, $19)`,
        [
          itemId,
          sessionId,
          orgId,
          i,
          it.exercise_id,
          String(it.exercise_name || 'Exercício').trim(),
          it.muscle_group_name || null,
          it.category_name || null,
          it.scheme_name || 'Padrão',
          it.scheme_type || 'series_retas',
          it.status === 'not_done' ? 'not_done' : 'completed',
          it.reason_not_done ? String(it.reason_not_done).trim() : null,
          Number(it.target_sets) || 1,
          String(it.target_reps || '10'),
          it.target_weight ? String(it.target_weight) : null,
          it.target_rest_time ? String(it.target_rest_time) : null,
          performedSetsJson,
          issuesJson,
          it.notes ? String(it.notes).trim() : null,
        ]
      );
    }

    // Se a sessão veio de um treino agendado, sincronizar com scheduled_workout_overrides como 'completed'
    if (scheduled_workout_id && session_date) {
      const overrideId = crypto.randomUUID();
      await client.query(
        `INSERT INTO scheduled_workout_overrides (
           id, organization_id, scheduled_workout_id, student_id, original_date,
           status, notes, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, 'completed', $6, NOW())
         ON CONFLICT (scheduled_workout_id, original_date)
         DO UPDATE SET
           status = 'completed',
           notes = EXCLUDED.notes,
           updated_at = NOW()`,
        [
          overrideId,
          orgId,
          scheduled_workout_id,
          student_id,
          session_date,
          `Atendimento realizado (${completedCount} concluídos, ${skippedCount} não realizados)`,
        ]
      );
    }

    await client.query('COMMIT');

    // Buscar a sessão completa criada com os itens
    const itemsRes = await pool.query(
      `SELECT * FROM student_attendance_session_items WHERE session_id = $1 ORDER BY position ASC`,
      [sessionId]
    );

    insertedSession.items = itemsRes.rows;
    res.status(201).json(insertedSession);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[AttendanceSessions] Erro ao registrar atendimento:', err);
    res.status(500).json({ error: 'Erro ao registrar atendimento do aluno.' });
  } finally {
    client.release();
  }
});

orgRouter.delete('/attendance-sessions/:id', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const sessionId = String(req.params.id);

    const sessionRes = await pool.query(
      `SELECT * FROM student_attendance_sessions WHERE id = $1 AND organization_id = $2`,
      [sessionId, orgId]
    );

    if (sessionRes.rows.length === 0) {
      return res.status(404).json({ error: 'Sessão de atendimento não encontrada.' });
    }

    const session = sessionRes.rows[0];

    // Se tinha vínculo com override 'completed', restaurar
    if (session.scheduled_workout_id && session.session_date) {
      await pool.query(
        `DELETE FROM scheduled_workout_overrides
         WHERE scheduled_workout_id = $1 AND original_date = $2 AND organization_id = $3 AND status = 'completed'`,
        [session.scheduled_workout_id, session.session_date, orgId]
      );
    }

    await pool.query(
      `DELETE FROM student_attendance_sessions WHERE id = $1 AND organization_id = $2`,
      [sessionId, orgId]
    );

    res.json({ message: 'Sessão de atendimento excluída com sucesso.' });
  } catch (err) {
    console.error('[AttendanceSessions] Erro ao excluir sessão:', err);
    res.status(500).json({ error: 'Erro ao excluir sessão de atendimento.' });
  }
});

// ============================================================================
// AVALIAÇÃO FÍSICA DO ALUNO (METODOLOGIA POLLOCK 7 DOBRAS)
// ============================================================================
function toPositiveNum(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function sanitizeCircumferences(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const allowedKeys = [
    'neck_cm',
    'shoulders_cm',
    'chest_cm',
    'waist_cm',
    'abdomen_cm',
    'hip_cm',
    'arm_right_cm',
    'arm_left_cm',
    'thigh_right_cm',
    'thigh_left_cm',
    'calf_right_cm',
    'calf_left_cm',
  ];
  const out: Record<string, number> = {};
  for (const key of allowedKeys) {
    const num = toPositiveNum((raw as Record<string, unknown>)[key]);
    if (num !== null) out[key] = Number(num.toFixed(2));
  }
  return out;
}

function computePollock7(params: {
  sex: 'Masculino' | 'Feminino';
  age: number;
  weight_kg: number;
  height_cm: number;
  chest_mm: number;
  midaxillary_mm: number;
  triceps_mm: number;
  subscapular_mm: number;
  abdominal_mm: number;
  suprailiac_mm: number;
  thigh_mm: number;
}) {
  const sum =
    params.chest_mm +
    params.midaxillary_mm +
    params.triceps_mm +
    params.subscapular_mm +
    params.abdominal_mm +
    params.suprailiac_mm +
    params.thigh_mm;

  const density =
    params.sex === 'Masculino'
      ? 1.112 - 0.00043499 * sum + 0.00000055 * sum * sum - 0.00028826 * params.age
      : 1.097 - 0.00046971 * sum + 0.00000056 * sum * sum - 0.00012828 * params.age;

  const rawBodyFat = (4.95 / density - 4.5) * 100;
  const bodyFatPercent = Math.max(0, Math.min(75, rawBodyFat));
  const fatMassKg = params.weight_kg * (bodyFatPercent / 100);
  const leanMassKg = Math.max(0, params.weight_kg - fatMassKg);
  const heightM = params.height_cm / 100;
  const bmi = params.weight_kg / (heightM * heightM);

  return {
    sum_skinfolds_mm: Number(sum.toFixed(2)),
    body_density: Number(density.toFixed(5)),
    body_fat_percent: Number(bodyFatPercent.toFixed(2)),
    fat_mass_kg: Number(fatMassKg.toFixed(2)),
    lean_mass_kg: Number(leanMassKg.toFixed(2)),
    bmi: Number(bmi.toFixed(2)),
  };
}

function formatAssessmentRow(row: any) {
  return {
    ...row,
    age: Number(row.age),
    weight_kg: Number(row.weight_kg),
    height_cm: Number(row.height_cm),
    chest_mm: Number(row.chest_mm),
    midaxillary_mm: Number(row.midaxillary_mm),
    triceps_mm: Number(row.triceps_mm),
    subscapular_mm: Number(row.subscapular_mm),
    abdominal_mm: Number(row.abdominal_mm),
    suprailiac_mm: Number(row.suprailiac_mm),
    thigh_mm: Number(row.thigh_mm),
    sum_skinfolds_mm: Number(row.sum_skinfolds_mm),
    body_density: Number(row.body_density),
    body_fat_percent: Number(row.body_fat_percent),
    fat_mass_kg: Number(row.fat_mass_kg),
    lean_mass_kg: Number(row.lean_mass_kg),
    bmi: Number(row.bmi),
    circumferences: row.circumferences || {},
  };
}

function parseAssessmentPayload(body: any) {
  const assessment_date = String(body.assessment_date || '').trim();
  const sex = body.sex === 'Masculino' || body.sex === 'Feminino' ? body.sex : null;
  const age = toPositiveNum(body.age);
  const weight_kg = toPositiveNum(body.weight_kg);
  const height_cm = toPositiveNum(body.height_cm);
  const chest_mm = toPositiveNum(body.chest_mm);
  const midaxillary_mm = toPositiveNum(body.midaxillary_mm);
  const triceps_mm = toPositiveNum(body.triceps_mm);
  const subscapular_mm = toPositiveNum(body.subscapular_mm);
  const abdominal_mm = toPositiveNum(body.abdominal_mm);
  const suprailiac_mm = toPositiveNum(body.suprailiac_mm);
  const thigh_mm = toPositiveNum(body.thigh_mm);

  if (!assessment_date) return { error: 'A data da avaliação é obrigatória.' } as const;
  if (!sex) return { error: 'Informe o sexo biológico (Masculino ou Feminino) para o cálculo de Pollock 7.' } as const;
  if (!age || !Number.isInteger(age) || age < 10 || age > 120) {
    return { error: 'Informe uma idade válida (entre 10 e 120 anos).' } as const;
  }
  if (!weight_kg || !height_cm) {
    return { error: 'Peso (kg) e altura (cm) devem ser maiores que zero.' } as const;
  }
  if (
    chest_mm === null ||
    midaxillary_mm === null ||
    triceps_mm === null ||
    subscapular_mm === null ||
    abdominal_mm === null ||
    suprailiac_mm === null ||
    thigh_mm === null
  ) {
    return { error: 'Todas as 7 dobras cutâneas (mm) devem ser informadas com valores positivos.' } as const;
  }

  return {
    data: {
      assessment_date,
      sex: sex as 'Masculino' | 'Feminino',
      age,
      weight_kg: Number(weight_kg.toFixed(2)),
      height_cm: Number(height_cm.toFixed(2)),
      chest_mm: Number(chest_mm.toFixed(2)),
      midaxillary_mm: Number(midaxillary_mm.toFixed(2)),
      triceps_mm: Number(triceps_mm.toFixed(2)),
      subscapular_mm: Number(subscapular_mm.toFixed(2)),
      abdominal_mm: Number(abdominal_mm.toFixed(2)),
      suprailiac_mm: Number(suprailiac_mm.toFixed(2)),
      thigh_mm: Number(thigh_mm.toFixed(2)),
      circumferences: sanitizeCircumferences(body.circumferences),
      photo_front: typeof body.photo_front === 'string' && body.photo_front.trim() ? body.photo_front.trim() : null,
      photo_back: typeof body.photo_back === 'string' && body.photo_back.trim() ? body.photo_back.trim() : null,
      photo_right: typeof body.photo_right === 'string' && body.photo_right.trim() ? body.photo_right.trim() : null,
      photo_left: typeof body.photo_left === 'string' && body.photo_left.trim() ? body.photo_left.trim() : null,
      notes: body.notes ? String(body.notes).trim() : null,
    },
  } as const;
}

function resolveAssessmentPhoto(
  incoming: string | null,
  previous: string | null,
  orgId: string
): string | null {
  if (!incoming) {
    if (previous) removeUploadedFileIfLocal(previous);
    return null;
  }
  if (incoming.startsWith('data:')) {
    if (previous) removeUploadedFileIfLocal(previous);
    return saveBase64MediaToFile(incoming, orgId);
  }
  return incoming;
}

orgRouter.get('/students/:studentId/assessments', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);

    const studentCheck = await pool.query(
      `SELECT id FROM students WHERE id = $1 AND organization_id = $2`,
      [studentId, orgId]
    );
    if (studentCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Aluno não encontrado.' });
    }

    const result = await pool.query(
      `SELECT * FROM student_physical_assessments
       WHERE organization_id = $1 AND student_id = $2
       ORDER BY assessment_date DESC, created_at DESC`,
      [orgId, studentId]
    );

    res.json(result.rows.map(formatAssessmentRow));
  } catch (err) {
    console.error('[PhysicalAssessments] Erro ao listar avaliações:', err);
    res.status(500).json({ error: 'Erro ao listar avaliações físicas.' });
  }
});

orgRouter.post('/students/:studentId/assessments', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);

    const studentCheck = await pool.query(
      `SELECT id FROM students WHERE id = $1 AND organization_id = $2`,
      [studentId, orgId]
    );
    if (studentCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Aluno não encontrado.' });
    }

    const parsed = parseAssessmentPayload(req.body);
    if ('error' in parsed) {
      return res.status(400).json({ error: parsed.error });
    }

    const d = parsed.data;
    const calc = computePollock7(d);
    const id = crypto.randomUUID();

    const photoFront = d.photo_front ? saveBase64MediaToFile(d.photo_front, orgId) : null;
    const photoBack = d.photo_back ? saveBase64MediaToFile(d.photo_back, orgId) : null;
    const photoRight = d.photo_right ? saveBase64MediaToFile(d.photo_right, orgId) : null;
    const photoLeft = d.photo_left ? saveBase64MediaToFile(d.photo_left, orgId) : null;

    const insertRes = await pool.query(
      `INSERT INTO student_physical_assessments (
        id, organization_id, student_id, assessment_date, methodology,
        sex, age, weight_kg, height_cm,
        chest_mm, midaxillary_mm, triceps_mm, subscapular_mm, abdominal_mm, suprailiac_mm, thigh_mm,
        sum_skinfolds_mm, body_density, body_fat_percent, fat_mass_kg, lean_mass_kg, bmi,
        circumferences, photo_front, photo_back, photo_right, photo_left, notes, created_by
      ) VALUES (
        $1, $2, $3, $4, 'pollock_7',
        $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20, $21,
        $22, $23, $24, $25, $26, $27, $28
      ) RETURNING *`,
      [
        id,
        orgId,
        studentId,
        d.assessment_date,
        d.sex,
        d.age,
        d.weight_kg,
        d.height_cm,
        d.chest_mm,
        d.midaxillary_mm,
        d.triceps_mm,
        d.subscapular_mm,
        d.abdominal_mm,
        d.suprailiac_mm,
        d.thigh_mm,
        calc.sum_skinfolds_mm,
        calc.body_density,
        calc.body_fat_percent,
        calc.fat_mass_kg,
        calc.lean_mass_kg,
        calc.bmi,
        JSON.stringify(d.circumferences),
        photoFront,
        photoBack,
        photoRight,
        photoLeft,
        d.notes,
        req.user?.id || null,
      ]
    );

    res.status(201).json(formatAssessmentRow(insertRes.rows[0]));
  } catch (err) {
    console.error('[PhysicalAssessments] Erro ao criar avaliação:', err);
    res.status(500).json({ error: 'Erro ao registrar avaliação física.' });
  }
});

orgRouter.put('/students/:studentId/assessments/:assessmentId', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const assessmentId = String(req.params.assessmentId);

    const existing = await pool.query(
      `SELECT id, photo_front, photo_back, photo_right, photo_left FROM student_physical_assessments WHERE id = $1 AND student_id = $2 AND organization_id = $3`,
      [assessmentId, studentId, orgId]
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Avaliação física não encontrada.' });
    }
    const prevRow = existing.rows[0];

    const parsed = parseAssessmentPayload(req.body);
    if ('error' in parsed) {
      return res.status(400).json({ error: parsed.error });
    }

    const d = parsed.data;
    const calc = computePollock7(d);

    const photoFront = resolveAssessmentPhoto(d.photo_front, prevRow.photo_front, orgId);
    const photoBack = resolveAssessmentPhoto(d.photo_back, prevRow.photo_back, orgId);
    const photoRight = resolveAssessmentPhoto(d.photo_right, prevRow.photo_right, orgId);
    const photoLeft = resolveAssessmentPhoto(d.photo_left, prevRow.photo_left, orgId);

    const updateRes = await pool.query(
      `UPDATE student_physical_assessments SET
        assessment_date = $1,
        sex = $2,
        age = $3,
        weight_kg = $4,
        height_cm = $5,
        chest_mm = $6,
        midaxillary_mm = $7,
        triceps_mm = $8,
        subscapular_mm = $9,
        abdominal_mm = $10,
        suprailiac_mm = $11,
        thigh_mm = $12,
        sum_skinfolds_mm = $13,
        body_density = $14,
        body_fat_percent = $15,
        fat_mass_kg = $16,
        lean_mass_kg = $17,
        bmi = $18,
        circumferences = $19,
        photo_front = $20,
        photo_back = $21,
        photo_right = $22,
        photo_left = $23,
        notes = $24,
        updated_at = NOW()
       WHERE id = $25 AND student_id = $26 AND organization_id = $27
       RETURNING *`,
      [
        d.assessment_date,
        d.sex,
        d.age,
        d.weight_kg,
        d.height_cm,
        d.chest_mm,
        d.midaxillary_mm,
        d.triceps_mm,
        d.subscapular_mm,
        d.abdominal_mm,
        d.suprailiac_mm,
        d.thigh_mm,
        calc.sum_skinfolds_mm,
        calc.body_density,
        calc.body_fat_percent,
        calc.fat_mass_kg,
        calc.lean_mass_kg,
        calc.bmi,
        JSON.stringify(d.circumferences),
        photoFront,
        photoBack,
        photoRight,
        photoLeft,
        d.notes,
        assessmentId,
        studentId,
        orgId,
      ]
    );

    res.json(formatAssessmentRow(updateRes.rows[0]));
  } catch (err) {
    console.error('[PhysicalAssessments] Erro ao atualizar avaliação:', err);
    res.status(500).json({ error: 'Erro ao atualizar avaliação física.' });
  }
});

orgRouter.delete('/students/:studentId/assessments/:assessmentId', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);
    const assessmentId = String(req.params.assessmentId);

    const delRes = await pool.query(
      `DELETE FROM student_physical_assessments
       WHERE id = $1 AND student_id = $2 AND organization_id = $3
       RETURNING id, photo_front, photo_back, photo_right, photo_left`,
      [assessmentId, studentId, orgId]
    );

    if (delRes.rows.length === 0) {
      return res.status(404).json({ error: 'Avaliação física não encontrada.' });
    }

    const removed = delRes.rows[0];
    removeUploadedFileIfLocal(removed.photo_front);
    removeUploadedFileIfLocal(removed.photo_back);
    removeUploadedFileIfLocal(removed.photo_right);
    removeUploadedFileIfLocal(removed.photo_left);

    res.json({ message: 'Avaliação física excluída com sucesso.' });
  } catch (err) {
    console.error('[PhysicalAssessments] Erro ao excluir avaliação:', err);
    res.status(500).json({ error: 'Erro ao excluir avaliação física.' });
  }
});

// ============================================================================
// EVOLUÇÃO DE CARGA / PESO POR EXERCÍCIO (APARELHO) DO ALUNO
// ============================================================================
orgRouter.get('/students/:studentId/exercise-progression', async (req: AuthRequest, res) => {
  try {
    const orgId = req.activeOrgId!;
    const studentId = String(req.params.studentId);

    const studentCheck = await pool.query(
      `SELECT id FROM students WHERE id = $1 AND organization_id = $2`,
      [studentId, orgId]
    );
    if (studentCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Aluno não encontrado.' });
    }

    const itemsRes = await pool.query(
      `SELECT
         sasi.exercise_id,
         sasi.exercise_name,
         sasi.muscle_group_name,
         sasi.performed_sets,
         sas.session_date,
         sas.workout_name,
         sas.started_at
       FROM student_attendance_session_items sasi
       JOIN student_attendance_sessions sas ON sasi.session_id = sas.id
       WHERE sas.organization_id = $1
         AND sas.student_id = $2
         AND sasi.status = 'completed'
       ORDER BY sas.session_date ASC, sas.started_at ASC`,
      [orgId, studentId]
    );

    const exercisesMap = new Map<
      string,
      { exercise_id: string; exercise_name: string; muscle_group_name: string | null }
    >();
    const history: {
      session_date: string;
      workout_name: string;
      exercise_id: string;
      exercise_name: string;
      muscle_group_name: string | null;
      max_weight_kg: number;
      avg_weight_kg: number;
      sets_count: number;
    }[] = [];

    for (const row of itemsRes.rows) {
      const sets = Array.isArray(row.performed_sets) ? row.performed_sets : [];
      const weights: number[] = [];

      for (const s of sets) {
        if (s && s.completed !== false && s.weight_kg !== undefined && s.weight_kg !== null && s.weight_kg !== '') {
          const parsed = Number(String(s.weight_kg).replace(',', '.').replace(/[^\d.]/g, ''));
          if (Number.isFinite(parsed) && parsed > 0) {
            weights.push(parsed);
          }
        }
      }

      if (weights.length === 0) continue;

      if (!exercisesMap.has(row.exercise_id)) {
        exercisesMap.set(row.exercise_id, {
          exercise_id: row.exercise_id,
          exercise_name: row.exercise_name,
          muscle_group_name: row.muscle_group_name || null,
        });
      }

      const maxWeight = Math.max(...weights);
      const avgWeight = weights.reduce((acc, w) => acc + w, 0) / weights.length;

      history.push({
        session_date: row.session_date,
        workout_name: row.workout_name,
        exercise_id: row.exercise_id,
        exercise_name: row.exercise_name,
        muscle_group_name: row.muscle_group_name || null,
        max_weight_kg: Number(maxWeight.toFixed(2)),
        avg_weight_kg: Number(avgWeight.toFixed(2)),
        sets_count: weights.length,
      });
    }

    const exercises = Array.from(exercisesMap.values()).sort((a, b) =>
      a.exercise_name.localeCompare(b.exercise_name, 'pt-BR')
    );

    res.json({ exercises, history });
  } catch (err) {
    console.error('[ExerciseProgression] Erro ao buscar evolução de carga:', err);
    res.status(500).json({ error: 'Erro ao carregar evolução de peso por aparelho.' });
  }
});
