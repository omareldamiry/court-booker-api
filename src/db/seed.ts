import { db } from "./index";
import { users, courts, courtAvailability } from "./schema";
import { hashPassword } from "../utils/password";

async function seed() {
  console.log("Seeding database...");

  // Create admin user
  const adminPassword = await hashPassword("admin123456");
  const [admin] = await db
    .insert(users)
    .values({
      email: "admin@courtbooker.com",
      passwordHash: adminPassword,
      name: "Admin User",
      role: "admin",
    })
    .returning();
  console.log("Created admin user:", admin?.email);

  // Create court owner
  const ownerPassword = await hashPassword("owner123456");
  const [owner] = await db
    .insert(users)
    .values({
      email: "owner@courtbooker.com",
      passwordHash: ownerPassword,
      name: "John Court Owner",
      phone: "+1234567890",
      role: "court_owner",
    })
    .returning();
  console.log("Created court owner:", owner?.email);

  // Create player
  const playerPassword = await hashPassword("player123456");
  const [player] = await db
    .insert(users)
    .values({
      email: "player@courtbooker.com",
      passwordHash: playerPassword,
      name: "Jane Player",
      phone: "+0987654321",
      role: "player",
    })
    .returning();
  console.log("Created player:", player?.email);

  // Create courts
  const courtData = [
    {
      ownerId: owner!.id,
      name: "Downtown Football Arena",
      description:
        "Premium 5-a-side football court with artificial turf and floodlights",
      address: "123 Main Street",
      city: "New York",
      size: "5v5",
      maxPlayers: 10,
      hourlyRate: "50.00",
      isVerified: true,
    },
    {
      ownerId: owner!.id,
      name: "Riverside Football Pitch",
      description:
        "Beautiful outdoor 7-a-side pitch with river views",
      address: "456 River Road",
      city: "New York",
      size: "7v7",
      maxPlayers: 14,
      hourlyRate: "75.00",
      isVerified: true,
    },
    {
      ownerId: owner!.id,
      name: "City Stadium Mini",
      description:
        "Indoor 5-a-side court perfect for all weather conditions",
      address: "789 Stadium Way",
      city: "Los Angeles",
      size: "5v5",
      maxPlayers: 10,
      hourlyRate: "60.00",
      isVerified: false,
    },
    {
      ownerId: owner!.id,
      name: "Grand Football Complex",
      description:
        "Full-size 11-a-side pitch with professional grade facilities",
      address: "321 Grand Avenue",
      city: "Chicago",
      size: "11v11",
      maxPlayers: 22,
      hourlyRate: "150.00",
      isVerified: true,
    },
  ];

  const createdCourts = await db.insert(courts).values(courtData).returning();
  console.log(`Created ${createdCourts.length} courts`);

  // Add availability for verified courts
  const availabilityData = [];
  for (const court of createdCourts.filter((c) => c.isVerified)) {
    // Monday to Friday, 8 AM to 10 PM
    for (let day = 1; day <= 5; day++) {
      availabilityData.push({
        courtId: court.id,
        dayOfWeek: day,
        startTime: "08:00",
        endTime: "22:00",
      });
    }
    // Saturday and Sunday, 9 AM to 8 PM
    for (const day of [0, 6]) {
      availabilityData.push({
        courtId: court.id,
        dayOfWeek: day,
        startTime: "09:00",
        endTime: "20:00",
      });
    }
  }

  if (availabilityData.length > 0) {
    await db.insert(courtAvailability).values(availabilityData);
    console.log(`Created ${availabilityData.length} availability slots`);
  }

  console.log("Seeding completed!");
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seeding failed:", err);
  process.exit(1);
});
