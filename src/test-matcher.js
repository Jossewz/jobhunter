import assert from 'node:assert/strict';
import { evaluateJob, extractApplicantsCount, parsePublishedAgeHours } from './matcher.js';
import {
  buildShortSummary,
  checkEducationFit,
  extractExperienceFromText,
  parseExperienceYears,
} from './scrapers/details.js';

// 1. Helpers unit checks
assert.equal(parsePublishedAgeHours('Hace 4 horas'), 4);
assert.equal(parsePublishedAgeHours('Hace 30 minutos'), 0.5);
assert.equal(parsePublishedAgeHours('Ayer'), 24);
assert.equal(parsePublishedAgeHours('Hace 2 semanas'), 336);
assert.equal(extractApplicantsCount('12 postulantes inscritos'), 12);
assert.equal(extractApplicantsCount('Sin dato visible'), null);
assert.equal(extractExperienceFromText('1 año de experiencia'), '1 año de experiencia');
assert.equal(extractExperienceFromText('Experiencia mínima de 6 meses en SQL'), '6 meses de experiencia');
assert.equal(extractExperienceFromText('Experiencia profesional mínima de 3 años'), '3 años de experiencia');
assert.equal(extractExperienceFromText('Sin experiencia previa'), 'Sin experiencia');
assert.equal(extractExperienceFromText('Conocimientos en Laravel y Docker'), null);
assert.equal(parseExperienceYears('Sin experiencia'), 0);
assert.equal(parseExperienceYears('6 meses de experiencia'), 0.5);
assert.equal(parseExperienceYears('1 año de experiencia'), 1);
assert.equal(parseExperienceYears('3 años de experiencia'), 3);
assert.equal(checkEducationFit('Profesional en Ingeniería Industrial, economía o mercadeo.').ok, false);
assert.equal(checkEducationFit('Ingeniería de Sistemas, Ingeniería Industrial o afines.').ok, true);
assert.equal(checkEducationFit('Tecnólogo en Desarrollo de Software con manejo de SQL.').ok, true);
assert.equal(checkEducationFit('Buscamos persona proactiva para análisis SQL.').ok, true);
const sumTest = buildShortSummary('Descripción de la oferta: Buscamos desarrollador backend. Trabajará con Laravel y PostgreSQL en Cartagena.', 90);
assert.ok(sumTest && sumTest.startsWith('Buscamos desarrollador backend.') && sumTest.length <= 90);
const abbrTest = buildShortSummary('¡ÚNETE A NUESTRO EQUIPO! FLOW GROUP S.A.S. busca auxiliar de sistemas en Cartagena.', 120);
assert.equal(abbrTest, '¡ÚNETE A NUESTRO EQUIPO! FLOW GROUP S.A.S. busca auxiliar de sistemas en Cartagena.');

// 2. Job matcher scenarios (ONLY_CARTAGENA=true, <24h pref, <=20 applicants pref)
const cases = [
  {
    name: 'Acepta Desarrollador Laravel Junior en Cartagena (< 24h, <= 20 postulantes)',
    job: {
      portal: 'computrabajo',
      title: 'Desarrollador Backend Laravel Junior',
      location: 'Cartagena de Indias, Bolívar',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 4 horas',
      snippet: 'PHP, Laravel, PostgreSQL, 12 postulantes',
      searchScope: 'cartagena',
    },
    expectAccepted: true,
    minScore: 130,
  },
  {
    name: 'Acepta Auxiliar Sistemas en Cartagena sin dato de postulantes (omite el criterio)',
    job: {
      portal: 'computrabajo',
      title: 'Auxiliar Sistemas',
      location: 'Cartagena de Indias, Bolívar',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 2 días',
      snippet: 'Soporte técnico, SQL',
      searchScope: 'cartagena',
    },
    expectAccepted: true,
    expectApplicantsNull: true,
  },
  {
    name: 'Penaliza pero evalúa cuando hay más de 20 postulantes',
    job: {
      portal: 'computrabajo',
      title: 'Desarrollador Backend Java',
      location: 'Cartagena de Indias, Bolívar',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 5 horas',
      snippet: 'Java, Spring Boot, PostgreSQL, 45 postulantes',
      searchScope: 'cartagena',
    },
    expectAccepted: true,
    expectApplicants: 45,
  },
  {
    name: 'Rechaza oferta Remota en Bogotá porque ahora es únicamente Cartagena de Indias',
    job: {
      portal: 'computrabajo',
      title: 'Desarrollador/a Java Jr',
      location: 'Bogotá, D.C., Bogotá, D.C.',
      modality: 'Remoto',
      publishedText: 'Hace 3 horas',
      snippet: 'Java, Spring Boot, Remoto',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza oferta antigua (> 7 días) en Cartagena',
    job: {
      portal: 'elempleo',
      title: 'Analista de inteligencia de negocios',
      location: 'Cartagena',
      modality: 'Presencial',
      publishedText: 'Hace 2 semanas',
      snippet: 'SQL, Power BI',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza Seguros / Sales Promoter en Cartagena',
    job: {
      portal: 'elempleo',
      title: 'Seguros col - insurance sales promoter (cartagena)',
      location: 'Cartagena',
      modality: 'Hibrido',
      publishedText: 'Hace 1 día',
      snippet: 'Ventas de seguros',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza Coordinador de Calidad en Cartagena',
    job: {
      portal: 'computrabajo',
      title: 'coordinador de calidad y sistema de gestion',
      location: 'Cartagena de Indias, Bolívar',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 4 horas',
      snippet: 'ISO 9001',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza Desarrollador de Marca o Variedades en Cartagena',
    job: {
      portal: 'computrabajo',
      title: 'desarrolladora de variedades',
      location: 'Cartagena de Indias, Bolívar',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 4 días',
      snippet: 'Comercial',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza roles Senior / Lead por título',
    job: {
      portal: 'getonbrd',
      title: 'Senior Software Engineer',
      location: 'Remoto (Colombia / LATAM)',
      modality: 'Remoto',
      publishedText: 'Hace 4 horas',
      snippet: 'Node.js, React, PostgreSQL',
      allowRemoteInCartagenaMode: true,
      searchScope: 'remoto',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza rol Senior por metadato de seniority aunque el título no diga Senior',
    job: {
      portal: 'getonbrd',
      title: 'Desarrollador Back-end',
      seniority: 'Senior',
      location: 'Remoto (Colombia / LATAM)',
      modality: 'Remoto',
      publishedText: 'Hace 5 horas',
      snippet: 'Java, Spring Boot, SQL',
      allowRemoteInCartagenaMode: true,
      searchScope: 'remoto',
    },
    expectAccepted: false,
  },
  {
    name: 'Acepta Desarrollador Semi Senior en Get on Board (no es Senior)',
    job: {
      portal: 'getonbrd',
      title: 'Desarrollador Semi Senior Full-Stack',
      seniority: 'Semi Senior',
      location: 'Remoto (Colombia / LATAM)',
      modality: 'Remoto',
      publishedText: 'Hace 6 horas',
      snippet: 'React, Node.js, PostgreSQL',
      allowRemoteInCartagenaMode: true,
      searchScope: 'remoto',
    },
    expectAccepted: true,
  },
  {
    name: 'Acepta Líder Técnico en Cartagena (solo se descarta si pide > 2 años de experiencia)',
    job: {
      portal: 'computrabajo',
      title: 'Líder Técnico de Desarrollo',
      location: 'Cartagena de Indias, Bolívar',
      modality: 'Presencial',
      publishedText: 'Hace 5 horas',
      snippet: 'Laravel, SQL, 1 año de experiencia',
      searchScope: 'cartagena',
    },
    expectAccepted: true,
  },
  {
    name: 'Rechaza Mecanico Junior en Cartagena aunque mencione software y tecnologo',
    job: {
      portal: 'spe',
      title: 'Mecanico Junior',
      location: 'CARTAGENA DE INDIAS, BOLÍVAR',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 3 horas',
      snippet: 'Conocimiento de vehículos y software de diagnóstico, tecnologo',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza ASESORA CORPORATIVA B2B aunque mencione excel y tecnologo',
    job: {
      portal: 'spe',
      title: 'ASESORA CORPORATIVA B2B',
      location: 'CARTAGENA DE INDIAS, BOLÍVAR',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 3 horas',
      snippet: 'Atención a clientes corporativos, manejo de excel, tecnologo',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Rechaza Auxiliar Operativo con solo excel y tecnologo (sin rol ni stack concreto)',
    job: {
      portal: 'spe',
      title: 'Auxiliar Operativo',
      location: 'CARTAGENA DE INDIAS, BOLÍVAR',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 2 horas',
      snippet: 'Gestión de inventario en excel, tecnologo',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
  {
    name: 'Acepta Practicante Universitario en Cartagena con stack concreto (Laravel, PostgreSQL)',
    job: {
      portal: 'spe',
      title: 'Practicante Universitario',
      location: 'CARTAGENA DE INDIAS, BOLÍVAR',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 2 horas',
      snippet: 'Apoyo en Laravel y PostgreSQL',
      searchScope: 'cartagena',
    },
    expectAccepted: true,
  },
  {
    name: 'Rechaza Desarrollador / Asesor Comercial con Moto aunque diga Desarrollador',
    job: {
      portal: 'computrabajo',
      title: 'Desarrollador / Asesor Comercial con Moto',
      location: 'Cartagena de Indias, Bolívar',
      modality: 'Presencial / por definir',
      publishedText: 'Hace 3 horas',
      snippet: 'Tu moto, tu zona, tus tenderos',
      searchScope: 'cartagena',
    },
    expectAccepted: false,
  },
];

let passed = 0;
for (const c of cases) {
  const res = evaluateJob(c.job, 25);
  assert.equal(
    res.accepted,
    c.expectAccepted,
    `Falló "${c.name}": esperaba accepted=${c.expectAccepted}, obtuvo ${res.accepted} (score=${res.score}, reason=${res.rejectReason})`,
  );
  if (c.minScore !== undefined) {
    assert.ok(res.score >= c.minScore, `Falló "${c.name}": esperaba score >= ${c.minScore}, obtuvo ${res.score}`);
  }
  if (c.expectApplicantsNull) {
    assert.equal(res.applicantsCount, null, `Falló "${c.name}": esperaba applicantsCount=null`);
  }
  if (c.expectApplicants !== undefined) {
    assert.equal(res.applicantsCount, c.expectApplicants);
  }
  passed++;
  console.log(
    `✅ ${c.name} -> accepted=${res.accepted}, score=${res.score}, ageH=${res.ageHours}, apps=${res.applicantsCount}${res.rejectReason ? `, reason=${res.rejectReason}` : ''}`,
  );
}

// Verify <24h scores higher than >24h for equivalent Cartagena offers
const fresh = evaluateJob({
  portal: 'computrabajo',
  title: 'Analista de Datos',
  location: 'Cartagena de Indias, Bolívar',
  publishedText: 'Hace 6 horas',
  snippet: 'SQL',
});
const older = evaluateJob({
  portal: 'computrabajo',
  title: 'Analista de Datos',
  location: 'Cartagena de Indias, Bolívar',
  publishedText: 'Hace 4 días',
  snippet: 'SQL',
});
assert.ok(fresh.score > older.score, 'Oferta <24h debe puntuar más alto que oferta de hace 4 días');
passed++;
console.log(`✅ Priorización <24h verificada (${fresh.score} pts vs ${older.score} pts)`);

console.log(`\nTodas las pruebas pasaron (${passed}/${cases.length + 1}).`);
