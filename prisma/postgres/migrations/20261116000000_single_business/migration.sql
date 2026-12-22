-- DropForeignKey
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_factoryId_fkey";

-- DropForeignKey
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_planId_fkey";

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_factoryId_fkey";

-- AlterTable
ALTER TABLE "Factory" DROP COLUMN "trialEndsAt",
DROP COLUMN "trialStartedAt";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "termsAcceptedAt",
DROP COLUMN "termsAcceptedIp",
DROP COLUMN "termsVersion";

-- DropTable
DROP TABLE "Plan";

-- DropTable
DROP TABLE "Subscription";

-- DropTable
DROP TABLE "BillingEvent";

-- DropTable
DROP TABLE "Invoice";

-- DropTable
DROP TABLE "InvoiceSequence";

-- DropTable
DROP TABLE "Lead";

