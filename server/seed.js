require('dotenv').config();
const pool = require('./db');
const faker = require('faker'); // we will install faker

async function seed(n = 120) {
  const conn = await pool.getConnection();
  try {
    for (let i=0;i<n;i++){
      const full_name = faker.name.findName();
      const email = faker.internet.email();
      const mobile = faker.phone.phoneNumber('9#########');
      const dob = faker.date.past(30, '2000-01-01').toISOString().slice(0,10);
      const gender = ['Male','Female','Other'][Math.floor(Math.random()*3)];
      const address = faker.address.streetAddress();
      await conn.query(`INSERT INTO persons (full_name,email,mobile,dob,gender,address) VALUES (?,?,?,?,?,?)`,[full_name,email,mobile,dob,gender,address]);
    }
    console.log('Seed complete');
  } catch(err) {
    console.error(err);
  } finally {
    conn.release();
    process.exit(0);
  }
}

seed();
